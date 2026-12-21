import { DbContextBar } from '@/components/db/Workspace'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
    buildKeyTree,
    collectLeafKeys,
    formatValue,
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
    const [pattern, setPattern] = useState('*')
    const [data, setData] = useState<RedisKeysResult>({ cursor: '0', keys: [] })
    const [selected, setSelected] = useState('')
    const [value, setValue] = useState<RedisValue | null>(null)
    const [editor, setEditor] = useState('')
    const [cliInput, setCliInput] = useState('')
    const [cliResult, setCliResult] = useState('')
    const [ttl, setTtl] = useState(0)
    const [db, setDb] = useState(session.db)
    const [dbInput, setDbInput] = useState(String(session.db))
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

    const keyTree = useMemo(() => buildKeyTree(data.keys, ':'), [data.keys])

    useEffect(() => {
        if (!pattern.trim() || pattern === '*') return
        const searchLower = pattern.toLowerCase().trim().replace(/\*/g, '')
        if (!searchLower) return
        const expanded = new Set<string>()

        function traverse(node: KeyTreeNode): boolean {
            if (node.isLeaf) {
                return (node.fullKey || node.name).toLowerCase().includes(searchLower)
            }
            let hasMatch = false
            for (const child of node.children) {
                if (traverse(child)) hasMatch = true
            }
            if (hasMatch) expanded.add(node.key)
            return hasMatch
        }

        for (const rootNode of keyTree) {
            traverse(rootNode)
        }
        if (expanded.size > 0) {
            setExpandedKeys((prev) => new Set([...prev, ...expanded]))
        }
    }, [pattern, keyTree])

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
        async (reset = true) => {
            const cur = reset ? '0' : cursorRef.current
            const reqId = ++keysReqIdRef.current
            try {
                const res = await API.redisKeys(session.id, pattern, cur)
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
                setData((d) => ({
                    cursor: nextCursor,
                    keys: reset ? keys : [...(Array.isArray(d?.keys) ? (d.keys as any) : []), ...keys],
                }))
            } catch (e: any) {
                if (reqId !== keysReqIdRef.current) return
                flash(t('client.loadKeysFail', { defaultValue: '加载键失败: {{error}}', error: e?.message || e }))
            }
        },
        [session.id, pattern, flash, t]
    )

    const loadValue = useCallback(
        async (key: string) => {
            if (!key) return
            setSelected(key)
            const reqId = ++activeValReqIdRef.current
            try {
                const v = await API.redisGet(session.id, key)
                if (reqId !== activeValReqIdRef.current) return
                setValue(v)
                setEditor(formatValue(v))
                setTtl(v.ttl)
            } catch (e: any) {
                if (reqId !== activeValReqIdRef.current) return
                flash(t('client.readFail', { defaultValue: '读取失败: {{error}}', error: e?.message || e }))
                setValue(null)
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
        setDbInput(String(session.db))
        loadKeys(true)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.id])

    const switchDb = async (target?: number) => {
        const n = typeof target === 'number' ? target : (Number(dbInput) || 0)
        if (n === db) return
        const reqId = ++dbReqIdRef.current
        try {
            await API.redisSelectDB(session.id, n)
            if (reqId !== dbReqIdRef.current) return
            const size = await API.redisDBSize(session.id).catch(() => 0)
            if (reqId !== dbReqIdRef.current) return
            setDb(n)
            setDbInput(String(n))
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

    const saveValue = async () => {
        if (!selected || !value) return
        try {
            await API.redisSet(session.id, selected, value.type, editor, ttl)
            flash(t('client.saved', '已保存'))
            await loadValue(selected)
            loadKeys(true)
        } catch (e: any) {
            flash(t('client.saveFail', { defaultValue: '保存失败: {{error}}', error: e?.message || e }))
        }
    }

    const handleCreateKey = async (
        newKey: string,
        keyType: RedisKeyType,
        serializedValue: string,
        keyTtl: number
    ) => {
        await API.redisSet(session.id, newKey, keyType, serializedValue, keyTtl)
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
        if (!psPattern.trim()) return
        try {
            await API.redisPSubscribe(session.id, psPattern.trim())
            setPsSubs((p) => (p.includes(psPattern.trim()) ? p : [...p, psPattern.trim()]))
            flash(t('client.psubscribed', { defaultValue: '已模式订阅 {{pattern}}', pattern: psPattern }))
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
            await API.redisUnsubscribe(session.id, ch)
            setPsSubs((p) => p.filter((x) => x !== ch))
        } catch (e: any) {
            flash(t('client.unsubFail', { defaultValue: '取消订阅失败: {{error}}', error: e?.message || e }))
        }
    }

    // ---- 键事件 ----
    const startKeyspace = async () => {
        try {
            await API.redisKeyspaceNotify(session.id, Number(ksDb) || 0, ksEvent.trim() || 'expired')
            flash(t('client.watching', { defaultValue: '已监听键事件 {{event}} @db{{db}}', event: ksEvent, db: ksDb }))
        } catch (e: any) {
            flash(t('client.watchFail', { defaultValue: '监听失败: {{error}}', error: e?.message || e }))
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
                        <div
                            key={item}
                            className={`${r.tabItem} ${tab === item ? r.active : ''}`}
                            onClick={() => setTab(item)}
                        >
                            {TAB_ICONS[item]}
                            <span>{getTabLabel(item)}</span>
                        </div>
                    ))}
                </div>
                <div className={r.tabRight}>
                    {session.mode && (
                        <span className={r.statusTag}>
                            {session.mode}
                        </span>
                    )}
                    {session.breaker && (
                        <span
                            className={r.statusTag}
                            style={{
                                color:
                                    session.breaker === 'closed'
                                        ? 'var(--success)'
                                        : session.breaker === 'half_open'
                                          ? 'var(--warning)'
                                          : 'var(--danger)',
                                borderColor:
                                    session.breaker === 'closed'
                                        ? 'color-mix(in srgb, var(--success) 35%, transparent)'
                                        : session.breaker === 'half_open'
                                          ? 'color-mix(in srgb, var(--warning) 35%, transparent)'
                                          : 'color-mix(in srgb, var(--danger) 35%, transparent)',
                            }}
                        >
                            {session.breaker}
                        </span>
                    )}
                </div>
            </div>

            <div className={r.contentArea}>
                {tab === 'keys' && (
                <KeysTab
                    session={session}
                    pattern={pattern}
                    setPattern={setPattern}
                    data={data}
                    selected={selected}
                    value={value}
                    editor={editor}
                    setEditor={setEditor}
                    ttl={ttl}
                    setTtl={setTtl}
                    db={db}
                    dbInput={dbInput}
                    setDbInput={setDbInput}
                    viewMode={viewMode}
                    setViewMode={setViewMode}
                    expandedKeys={expandedKeys}
                    toggleExpand={toggleExpand}
                    keyTree={keyTree}
                    cliInput={cliInput}
                    setCliInput={setCliInput}
                    cliResult={cliResult}
                    setCliResult={setCliResult}
                    loadKeys={loadKeys}
                    loadValue={loadValue}
                    switchDb={switchDb}
                    saveValue={saveValue}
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
                startKeyspace={startKeyspace}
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
            <DbContextBar engine="Redis" session={session} path={['DB ' + db, tab === 'keys' ? selected : '']} />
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
