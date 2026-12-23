import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from '@/components/ui'
import { Database, Zap, ShieldCheck, Radio, Bell, ListOrdered, Activity } from 'lucide-react'
import { API } from '@/api'
import type {
    RedisKeysResult,
    RedisKeyItem,
    RedisSessionInfo,
    RedisValue,
    RedisPipelineResult,
    RedisTransactionResult,
    RedisMonitorInfo,
    RedisSlowLogEntry,
    RedisQueueItem,
} from '@/types'
import { ConfirmModal, ConfirmState } from '@/components/Modal'
import { useTranslation } from 'react-i18next'
import {
    KeyTreeNode,
    Tab,
    TABS,
    TAB_LABEL,
    collectLeafKeys,
    quoteRedisArg,
} from '@/pages/redis/redisTypes'
import KeysTab from '@/pages/redis/KeysTab'
import CreateKeyModal, { RedisKeyType } from '@/pages/redis/CreateKeyModal'
import BatchPanel from '@/pages/redis/BatchPanel'
import PubSubTab from '@/pages/redis/PubSubTab'
import KeyspaceTab from '@/pages/redis/KeyspaceTab'
import QueueTab from '@/pages/redis/QueueTab'
import MonitorTab from '@/pages/redis/MonitorTab'
import r from '@/pages/redis/RedisClient.module.less'

const TAB_ICONS: Record<Tab, ReactNode> = {
    keys: <Database size={13} />,
    pipeline: <Zap size={13} />,
    tx: <ShieldCheck size={13} />,
    pubsub: <Radio size={13} />,
    keyspace: <Bell size={13} />,
    queue: <ListOrdered size={13} />,
    monitor: <Activity size={13} />,
}

interface Props {
    session: RedisSessionInfo
    onClose: () => void
    onDbChange: (id: string, db: number, dbSize: number) => void
    active?: boolean
}

export default function RedisClient({ session, onClose, onDbChange, active = true }: Props) {
    const { t } = useTranslation(['redis', 'common'])
    const [tab, setTab] = useState<Tab>('keys')
    const [createKeyOpen, setCreateKeyOpen] = useState(false)

    // ---- 键值浏览 ----
    const [pattern, setPattern] = useState('')
    const [scanning, setScanning] = useState(false)
    const [reading, setReading] = useState(false)
    const [data, setData] = useState<RedisKeysResult>({ cursor: '0', keys: [] })
    const [selected, setSelected] = useState('')
    const [value, setValue] = useState<RedisValue | null>(null)
    const [db, setDb] = useState(session.db)
    const cursorRef = useRef('0')
    const activeValReqIdRef = useRef(0)
    const keysReqIdRef = useRef(0)
    const dbReqIdRef = useRef(0)

    // ---- 树状分层视图 ----
    const [viewMode, setViewMode] = useState<'tree' | 'flat'>('tree')
    const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())

    const toggleExpand = useCallback((nodeKey: string) => {
        setExpandedKeys((prev) => {
            const next = new Set(prev)
            if (next.has(nodeKey)) next.delete(nodeKey)
            else next.add(nodeKey)
            return next
        })
    }, [])

    // ---- 监控 ----
    const [monitor, setMonitor] = useState<RedisMonitorInfo | null>(null)

    // ---- Pipeline / 事务 ----
    const [batchCmds, setBatchCmds] = useState('')
    const [batchWatch, setBatchWatch] = useState('')
    const [batchResult, setBatchResult] = useState<RedisPipelineResult | RedisTransactionResult | null>(null)

    // ---- Pub/Sub ----
    const [psChannel, setPsChannel] = useState('')
    const [psPattern, setPsPattern] = useState('')
    const [psPayload, setPsPayload] = useState('')
    const [psSubs, setPsSubs] = useState<string[]>([])

    // ---- 键事件 ----
    const [ksDb, setKsDb] = useState(session.db)
    const [ksEvent, setKsEvent] = useState('expired')
    const [ksWatching, setKsWatching] = useState(false)

    // ---- 队列 ----
    const [qName, setQName] = useState('')
    const [qPayload, setQPayload] = useState('')
    const [qMode, setQMode] = useState<'list' | 'stream'>('list')
    const [qTimeout, setQTimeout] = useState(1)
    const [qLen, setQLen] = useState(0)
    const [qOut, setQOut] = useState<RedisQueueItem | null>(null)

    // ---- 慢日志 ----
    const [slowLogs, setSlowLogs] = useState<RedisSlowLogEntry[]>([])

    const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }
    const [confirmState, setConfirmState] = useState<ConfirmState>(emptyConfirm)

    const flash = useCallback((m: string) => {
        if (!m) return
        const lower = m.toLowerCase()
        if (m.includes('失败') || m.includes('ERROR') || m.includes('错误') || lower.includes('fail') || lower.includes('error')) {
            toast.error(m)
        } else if (
            m.includes('成功') ||
            m.includes('已保存') ||
            m.includes('已发布') ||
            m.includes('已入队') ||
            m.includes('已订阅') ||
            m.includes('已美化') ||
            m.includes('已压缩') ||
            m.includes('完成') ||
            m.includes('已出队') ||
            m.includes('已监听') ||
            lower.includes('success') ||
            lower.includes('saved') ||
            lower.includes('published') ||
            lower.includes('enqueued') ||
            lower.includes('subscribed') ||
            lower.includes('done')
        ) {
            toast.success(m)
        } else if (m.includes('不是合法') || m.includes('冲突') || m.includes('警告') || m.includes('中止') || lower.includes('aborted') || lower.includes('warn') || lower.includes('conflict')) {
            toast.warning(m)
        } else {
            toast.info(m)
        }
    }, [])

    const loadKeys = useCallback(
        async (reset = true, query = pattern) => {
            const cur = reset ? '0' : cursorRef.current
            const reqId = ++keysReqIdRef.current
            setScanning(true)
            try {
                const match = !query ? '*' : /[*?\[]/.test(query) ? query : '*' + query + '*'
                const res = await API.redisKeys(session.id, match, cur)
                if (reqId !== keysReqIdRef.current) return
                const rawKeys = Array.isArray(res?.keys) ? res.keys : []
                const keys: RedisKeyItem[] = rawKeys
                    .map((item: any) => {
                        if (typeof item === 'string') return { key: item, type: 'string', ttl: -1 } as RedisKeyItem
                        if (item && typeof item === 'object' && item.key) {
                            return {
                                key: String(item.key),
                                type: (item.type || 'string') as any,
                                ttl: Number(item.ttl ?? -1),
                            } as RedisKeyItem
                        }
                        return null
                    })
                    .filter(Boolean) as RedisKeyItem[]
                const nextCursor = String(res?.cursor ?? '0')
                cursorRef.current = nextCursor
                setPattern(query)
                setData(previous => {
                    // SCAN may return a key more than once, even across pages.
                    const unique = new Map<string, RedisKeyItem | string>()
                    if (!reset) for (const item of previous.keys) unique.set(typeof item === 'string' ? item : item.key, item)
                    for (const item of keys) unique.set(item.key, item)
                    return { cursor: nextCursor, keys: Array.from(unique.values()) }
                })
            } catch (e: any) {
                if (reqId !== keysReqIdRef.current) return
                flash(t('client.loadKeysFail', { defaultValue: '加载键失败: {{error}}', error: e?.message || e }))
            } finally {
                if (reqId === keysReqIdRef.current) setScanning(false)
            }
        },
        [session.id, pattern, flash, t]
    )

    const loadValue = useCallback(
        async (key: string) => {
            if (!key) return
            setSelected(key)
            setReading(true)
            const reqId = ++activeValReqIdRef.current
            try {
                const v = await API.redisGet(session.id, key)
                if (reqId !== activeValReqIdRef.current) return
                setValue(v)
            } catch (e: any) {
                if (reqId !== activeValReqIdRef.current) return
                flash(t('client.readFail', { defaultValue: '读取失败: {{error}}', error: e?.message || e }))
                setValue(null)
            } finally {
                if (reqId === activeValReqIdRef.current) setReading(false)
            }
        },
        [session.id, flash, t]
    )

    useEffect(() => {
        activeValReqIdRef.current++
        keysReqIdRef.current++
        dbReqIdRef.current++
        cursorRef.current = '0'
        setData({ cursor: '0', keys: [] })
        setSelected('')
        setValue(null)
        setDb(session.db)
        setKsWatching(false)
        setReading(false)
        setExpandedKeys(new Set())
        setPattern('')
        loadKeys(true, '')
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.id])

    const switchDb = async (target: number) => {
        const n = target
        if (n === db) return
        const reqId = ++dbReqIdRef.current
        try {
            await API.redisSelectDB(session.id, n)
            if (reqId !== dbReqIdRef.current) return
            const size = await API.redisDBSize(session.id).catch(() => 0)
            if (reqId !== dbReqIdRef.current) return
            activeValReqIdRef.current++
            setReading(false)
            setExpandedKeys(new Set())
            setDb(n)
            setSelected('')
            setValue(null)
            cursorRef.current = '0'
            setData({ cursor: '0', keys: [] })
            await loadKeys(true)
            onDbChange(session.id, n, size)
        } catch (e: any) {
            if (reqId !== dbReqIdRef.current) return
            flash(t('client.switchDbFail', { defaultValue: '切换数据库失败: {{error}}', error: e?.message || e }))
        }
    }

    const handleCreateKey = async (
        newKey: string,
        keyType: RedisKeyType,
        serializedValue: string,
        keyTtl: number,
        overwrite: boolean
    ) => {
        await API.redisSet(session.id, newKey, keyType, serializedValue, keyTtl, overwrite)
        flash(t('client.keyCreated', { defaultValue: '已成功创建键 [{{key}}]', key: newKey }))
        await loadKeys(true)
        await loadValue(newKey)
    }

    const delKey = (keyName?: string) => {
        const k = keyName || selected
        if (!k) return
        setConfirmState({
            open: true,
            title: t('client.deleteKeyTitle', '删除键'),
            danger: true,
            message: t('client.deleteKeyConfirm', { defaultValue: '确认删除键 {{key}} ？该操作不可撤销。', key: k }),
            onConfirm: async () => {
                setConfirmState(emptyConfirm)
                try {
                    await API.redisDelete(session.id, k)
                    if (selected === k) {
                        setSelected('')
                        setValue(null)
                    }
                    loadKeys(true)
                } catch (e: any) {
                    flash(t('client.deleteFail', { defaultValue: '删除失败: {{error}}', error: e?.message || e }))
                }
            },
        })
    }

    const handleKeyDeleted = useCallback((deletedKey: string) => {
        if (selected === deletedKey) {
            setSelected('')
            setValue(null)
        }
        loadKeys(true)
    }, [selected, loadKeys])

    const delFolder = useCallback((node: KeyTreeNode) => {
        const leafKeys = collectLeafKeys(node)
        if (leafKeys.length === 0) return
        setConfirmState({
            open: true,
            title: t('client.deleteFolderTitle', '批量删除文件夹'),
            danger: true,
            message: t('client.deleteFolderConfirm', { defaultValue: '确认删除文件夹“{{name}}”下的所有 {{count}} 个 Key？该操作不可撤销！', name: node.name, count: leafKeys.length }),
            onConfirm: async () => {
                setConfirmState(emptyConfirm)
                try {
                    const BATCH_SIZE = 500
                    for (let i = 0; i < leafKeys.length; i += BATCH_SIZE) {
                        const chunk = leafKeys.slice(i, i + BATCH_SIZE)
                        const args = chunk.map(quoteRedisArg).join(' ')
                        const res = await API.redisPipeline(session.id, [`UNLINK ${args}`])
                        const first = res?.results?.[0]
                        if (res?.error || first?.error || (first?.result && String(first.result).startsWith('ERR'))) {
                            await API.redisPipeline(session.id, [`DEL ${args}`])
                        }
                    }
                    if (selected && leafKeys.includes(selected)) {
                        setSelected('')
                        setValue(null)
                    }
                    flash(t('client.batchDeleteSuccess', { defaultValue: '已成功批量删除 {{count}} 个 Key', count: leafKeys.length }))
                    loadKeys(true)
                } catch (e: any) {
                    flash(t('client.batchDeleteFail', { defaultValue: '批量删除失败: {{error}}', error: e?.message || e }))
                }
            },
        })
    }, [session.id, selected, flash, loadKeys, t])

    const runRaw = async (cmd: string) => {
        if (!cmd.trim()) return
        try {
            const r = await API.redisRaw(session.id, cmd)
            return r.result ?? ''
        } catch (e: any) {
            return 'ERROR: ' + (e?.message || e)
        }
    }

    // ---- Pipeline ----
    const runPipeline = async () => {
        const cmds = batchCmds.split('\n').map((s) => s.trim()).filter(Boolean)
        if (cmds.length === 0) return
        try {
            const res = await API.redisPipeline(session.id, cmds)
            setBatchResult(res)
            flash(t('client.pipelineDone', 'Pipeline 执行完成'))
        } catch (e: any) {
            flash(t('client.pipelineFail', { defaultValue: 'Pipeline 失败: {{error}}', error: e?.message || e }))
        }
    }

    // ---- 事务 ----
    const runTx = async () => {
        const cmds = batchCmds.split('\n').map((s) => s.trim()).filter(Boolean)
        if (cmds.length === 0) return
        const watch = batchWatch.split(',').map((s) => s.trim()).filter(Boolean)
        try {
            const res = await API.redisTransaction(session.id, watch, cmds)
            setBatchResult(res)
            flash(res.aborted ? t('client.txAborted', '事务因 WATCH 冲突被中止') : t('client.txDone', '事务执行完成'))
        } catch (e: any) {
            flash(t('client.txFail', { defaultValue: '事务失败: {{error}}', error: e?.message || e }))
        }
    }

    // ---- Pub/Sub ----
    const doSubscribe = async () => {
        if (!psChannel.trim()) return
        try {
            await API.redisSubscribe(session.id, psChannel.trim())
            setPsSubs((p) => (p.includes(psChannel.trim()) ? p : [...p, psChannel.trim()]))
            flash(t('client.subscribed', { defaultValue: '已订阅 {{channel}}', channel: psChannel }))
        } catch (e: any) {
            flash(t('client.subFail', { defaultValue: '订阅失败: {{error}}', error: e?.message || e }))
        }
    }
    const doPSubscribe = async () => {
        const pat = psPattern.trim()
        if (!pat) return
        const subKey = `~${pat}`
        try {
            await API.redisPSubscribe(session.id, pat)
            setPsSubs((p) => (p.includes(subKey) ? p : [...p, subKey]))
            flash(t('client.psubscribed', { defaultValue: '已模式订阅 {{pattern}}', pattern: pat }))
        } catch (e: any) {
            flash(t('client.subFail', { defaultValue: '订阅失败: {{error}}', error: e?.message || e }))
        }
    }
    const doPublish = async () => {
        if (!psChannel.trim()) return
        try {
            await API.redisPublish(session.id, psChannel.trim(), psPayload)
            flash(t('client.published', '已发布'))
        } catch (e: any) {
            flash(t('client.pubFail', { defaultValue: '发布失败: {{error}}', error: e?.message || e }))
        }
    }
    const doUnsub = async (ch: string) => {
        try {
            await API.redisUnsubscribe(session.id, ch, ch.startsWith('~'))
            setPsSubs((p) => p.filter((x) => x !== ch))
        } catch (e: any) {
            flash(t('client.unsubFail', { defaultValue: '取消订阅失败: {{error}}', error: e?.message || e }))
        }
    }

    // ---- 键事件 ----
    const startKeyspace = async (confirmConfigSet = false) => {
        const targetDb = Number(ksDb) || 0
        const targetEvent = ksEvent.trim() || 'expired'
        try {
            await API.redisKeyspaceNotify(session.id, targetDb, targetEvent, confirmConfigSet)
            setKsWatching(true)
            flash(t('client.watching', { defaultValue: '已监听键事件 {{event}} @db{{db}}', event: targetEvent, db: targetDb }))
        } catch (e: any) {
            const msg = String(e?.message || e || '')
            if (msg.includes('CONFIG_CONFIRM_REQUIRED:')) {
                const detail = msg.split('CONFIG_CONFIRM_REQUIRED:')[1] || ''
                setConfirmState({
                    open: true,
                    title: t('keyspace.confirmConfigTitle', '修改 Redis 全局配置'),
                    danger: true,
                    message: t('keyspace.confirmConfigMsg', {
                        defaultValue: '{{detail}}。该操作会影响整个 Redis 实例（停止监听时会尝试恢复原值），是否继续？',
                        detail,
                    }),
                    onConfirm: async () => {
                        setConfirmState(emptyConfirm)
                        await startKeyspace(true)
                    },
                })
                return
            }
            flash(t('client.watchFail', { defaultValue: '监听失败: {{error}}', error: msg }))
        }
    }
    const stopKeyspace = async () => {
        try {
            await API.redisKeyspaceNotify(session.id, Number(ksDb) || 0, 'off', false)
            setKsWatching(false)
            flash(t('client.watchStopped', '已停止键事件监听'))
        } catch (e: any) {
            setKsWatching(false)
            flash(t('client.watchStopFail', { defaultValue: '停止监听失败: {{error}}', error: e?.message || e }))
        }
    }

    // ---- 队列 ----
    const enqueue = async () => {
        if (!qName.trim()) return
        try {
            await API.redisQueueEnqueue(session.id, qName.trim(), qPayload, qMode)
            setQLen(await API.redisQueueLength(session.id, qName.trim(), qMode).catch(() => 0))
            flash(t('client.enqueued', '已入队'))
        } catch (e: any) {
            flash(t('client.enqueueFail', { defaultValue: '入队失败: {{error}}', error: e?.message || e }))
        }
    }
    const dequeue = async () => {
        if (!qName.trim()) return
        try {
            const item = await API.redisQueueDequeue(session.id, qName.trim(), qMode, Number(qTimeout) || 1)
            setQOut(item)
            setQLen(await API.redisQueueLength(session.id, qName.trim(), qMode).catch(() => 0))
        } catch (e: any) {
            flash(t('client.dequeueFail', { defaultValue: '出队失败: {{error}}', error: e?.message || e }))
        }
    }

    // ---- 监控 ----
    const refreshMonitor = useCallback(async () => {
        try {
            const m = await API.redisMonitor(session.id)
            setMonitor(m)
        } catch (e: any) {
            flash(t('client.monitorReadFail', { defaultValue: '监控读取失败: {{error}}', error: e?.message || e }))
        }
    }, [session.id, flash, t])

    const refreshSlowLog = useCallback(async () => {
        try {
            setSlowLogs(await API.redisSlowLog(session.id, 20))
        } catch (e: any) {
            flash(t('client.slowLogReadFail', { defaultValue: '慢日志读取失败: {{error}}', error: e?.message || e }))
        }
    }, [session.id, flash, t])

    useEffect(() => {
        if (tab === 'monitor') refreshMonitor()
        if (tab === 'keyspace') refreshSlowLog()
    }, [tab, refreshMonitor, refreshSlowLog])

    const getTabLabel = (item: Tab): string => {
        switch (item) {
            case 'keys': return t('tabs.keys', '键值')
            case 'pipeline': return t('tabs.pipeline', 'Pipeline')
            case 'tx': return t('tabs.tx', '事务')
            case 'pubsub': return t('tabs.pubsub', '发布订阅')
            case 'keyspace': return t('tabs.keyspace', '键事件')
            case 'queue': return t('tabs.queue', '队列')
            case 'monitor': return t('tabs.monitor', '实时监控')
            default: return TAB_LABEL[item] || item
        }
    }

    return (
        <div className={r.redisPane}>
            <div className={r.tabBar}>
                <div className={r.tabList}>
                    {TABS.map((item) => (
                        <button
                            type="button"
                            aria-pressed={tab === item}
                            key={item}
                            className={`${r.tabItem} ${tab === item ? r.active : ''}`}
                            onClick={() => setTab(item)}
                        >
                            {TAB_ICONS[item]}
                            <span>{getTabLabel(item)}</span>
                        </button>
                    ))}
                </div>
                <div className={r.tabRight}>
                    {session.mode && (
                        <span className={r.statusTag}>
                            {session.mode}
                        </span>
                    )}
                    {session.breaker && (
                        <span className={r.statusTag} data-state={session.breaker} title={t('monitor.breaker')}>
                            <ShieldCheck size={13} />
                            {session.breaker === 'closed' ? t('monitor.healthy') : session.breaker}
                        </span>
                    )}
                </div>
            </div>

            <div className={r.contentArea}>
                {tab === 'keys' && (
                <KeysTab
                    key={session.id}
                    session={session}
                    pattern={pattern}
                    scanning={scanning}
                    reading={reading}
                    data={data}
                    selected={selected}
                    value={value}
                    db={db}
                    viewMode={viewMode}
                    setViewMode={setViewMode}
                    expandedKeys={expandedKeys}
                    toggleExpand={toggleExpand}
                    setExpandedKeys={setExpandedKeys}
                    loadKeys={loadKeys}
                    loadValue={loadValue}
                    switchDb={switchDb}
                    delKey={delKey}
                    onKeyDeleted={handleKeyDeleted}
                    delFolder={delFolder}
                    runRaw={runRaw}
                    flash={flash}
                    onOpenCreateKey={() => setCreateKeyOpen(true)}
                />
            )}

            {tab === 'pipeline' && (
                <BatchPanel
                    title={t('batch.pipelineTitle', 'Pipeline 批量执行（非事务，依次发送）')}
                    cmds={batchCmds}
                    setCmds={setBatchCmds}
                    watch={batchWatch}
                    setWatch={setBatchWatch}
                    onRun={runPipeline}
                    runLabel={t('batch.pipelineRun', '执行 Pipeline')}
                    result={batchResult}
                />
            )}

            {tab === 'tx' && (
                <BatchPanel
                    title={t('batch.txTitle', '事务 MULTI / EXEC / WATCH（乐观锁）')}
                    cmds={batchCmds}
                    setCmds={setBatchCmds}
                    watch={batchWatch}
                    setWatch={setBatchWatch}
                    onRun={runTx}
                    runLabel={t('batch.txRun', '执行事务')}
                    result={batchResult}
                    showWatch
                />
            )}

            <PubSubTab
                sessionId={session.id}
                active={active}
                visible={tab === 'pubsub'}
                psChannel={psChannel}
                setPsChannel={setPsChannel}
                psPattern={psPattern}
                setPsPattern={setPsPattern}
                psPayload={psPayload}
                setPsPayload={setPsPayload}
                psSubs={psSubs}
                doSubscribe={doSubscribe}
                doPSubscribe={doPSubscribe}
                doPublish={doPublish}
                doUnsub={doUnsub}
            />

            <KeyspaceTab
                sessionId={session.id}
                active={active}
                visible={tab === 'keyspace'}
                ksDb={ksDb}
                setKsDb={setKsDb}
                ksEvent={ksEvent}
                setKsEvent={setKsEvent}
                slowLogs={slowLogs}
                ksWatching={ksWatching}
                startKeyspace={() => startKeyspace(false)}
                stopKeyspace={stopKeyspace}
            />

            {tab === 'queue' && (
                <QueueTab
                    qName={qName}
                    setQName={setQName}
                    qPayload={qPayload}
                    setQPayload={setQPayload}
                    qMode={qMode}
                    setQMode={setQMode}
                    qTimeout={qTimeout}
                    setQTimeout={setQTimeout}
                    qLen={qLen}
                    qOut={qOut}
                    enqueue={enqueue}
                    dequeue={dequeue}
                />
            )}

            {tab === 'monitor' && (
                <MonitorTab
                    monitor={monitor}
                    refreshMonitor={refreshMonitor}
                />
            )}
            </div>
            <CreateKeyModal
                open={createKeyOpen}
                currentDb={db}
                onClose={() => setCreateKeyOpen(false)}
                onCreate={handleCreateKey}
            />
            <ConfirmModal state={confirmState} onCancel={() => setConfirmState(emptyConfirm)} />
        </div>
    )
}
