import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Inline, Segmented, Switch, Tag, toast } from '@/components/ui'
import {
    Activity,
    AlertTriangle,
    Cpu,
    HardDrive,
    Radio as RadioIcon,
    RotateCw,
    Search,
    Server,
    Zap,
} from 'lucide-react'
import { API } from '@/api'
import { errorMessage, formatBytes } from '@/utils'
import { MongoHealthInfo, MongoServerStatus, MongoSessionInfo } from '@/types'
import { useDbMonitor, metric } from '@/components/db/hooks/useDbMonitor'
import { DbNotice } from '@/components/db/Workspace'
import MongoCurrentOpsSection, { ParsedCurrentOp } from './status/MongoCurrentOpsSection'
import MongoSlowQueriesSection, { ParsedSlowQuery } from './status/MongoSlowQueriesSection'
import MongoServerParamsSection from './status/MongoServerParamsSection'
import s from './StatusPanel.module.less'

interface Props {
    session: MongoSessionInfo
    databases?: string[]
    active?: boolean
    visible?: boolean
    connected?: boolean
}

function fmtMb(mb?: number): string {
    if (mb === undefined || mb === null || isNaN(mb) || mb <= 0) return '-'
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`
    return `${mb} MB`
}

export default function StatusPanel({ session, databases = [], active = true, visible = true, connected = true }: Props) {
    const { t } = useTranslation(['db', 'common'])
    const id = session.id
    const [subTab, setSubTab] = useState<'overview' | 'currentOps' | 'slowQueries' | 'serverStatus'>('overview')
    const [autoRefresh, setAutoRefresh] = useState(false)
    const [searchParam, setSearchParam] = useState('')
    const [killingOp, setKillingOp] = useState<string | number | null>(null)

    const [profilerDb, setProfilerDb] = useState<string>(session.database || databases[0] || 'admin')
    const [profilerStatus, setProfilerStatus] = useState<{ was?: number; slowms?: number } | null>(null)
    const [rawSlowQueries, setRawSlowQueries] = useState<string[]>([])
    const [loadingSlow, setLoadingSlow] = useState(false)
    const [slowError, setSlowError] = useState('')
    const [profilerModalOpen, setProfilerModalOpen] = useState(false)
    const [editLevel, setEditLevel] = useState<number>(1)
    const [editSlowMs, setEditSlowMs] = useState<number>(100)
    const [savingProfiler, setSavingProfiler] = useState(false)

    const slowReqIdRef = useRef(0)

    const { status = null, details, busy, refresh: loadData, error } = useDbMonitor<
        MongoServerStatus | null,
        { health: MongoHealthInfo | null; client: Record<string, any>; rawOps: string[] }
    >({
        target: id,
        active,
        visible,
        connected,
        interval: autoRefresh ? 3 : 0,
        core: () => API.mongoServerStatus(id),
        counters: (st) => {
            const q = Number(st?.opcounters?.query ?? 0)
            const ins = Number(st?.opcounters?.insert ?? 0)
            const upd = Number(st?.opcounters?.update ?? 0)
            const del = Number(st?.opcounters?.delete ?? 0)
            return {
                connections: metric(st?.connections?.current),
                count: st?.opcounters ? q + ins + upd + del : null,
                uptime: metric(st?.uptime),
                hit: null,
            }
        },
        details: async () => {
            const [h, cl, op] = await Promise.all([
                API.mongoHealthCheck(id).catch(() => null),
                API.mongoClientStats(id).catch(() => ({} as Record<string, any>)),
                API.mongoCurrentOps(id).catch(() => [] as string[]),
            ])
            return { health: h, client: cl || {}, rawOps: op || [] }
        },
    })

    const health = details?.health ?? null
    const client = details?.client ?? {}
    const rawOps = details?.rawOps ?? []

    const currentOpsList = useMemo((): ParsedCurrentOp[] => {
        return rawOps.map((str, idx) => {
            let obj: any = {}
            try {
                obj = JSON.parse(str)
            } catch {
                obj = { raw: str }
            }
            let cmdSummary = ''
            if (obj.command) {
                try {
                    cmdSummary = JSON.stringify(obj.command)
                } catch {
                    cmdSummary = String(obj.command)
                }
            }
            return {
                opid: obj.opid ?? idx,
                active: Boolean(obj.active),
                secs_running: obj.secs_running ?? 0,
                microsecs_running: obj.microsecs_running,
                op: obj.op || '-',
                ns: obj.ns || '-',
                client: obj.client || obj.client_s || '-',
                commandSummary: cmdSummary || '-',
                raw: obj,
            }
        })
    }, [rawOps])

    const handleKillOp = async (opid: string | number) => {
        setKillingOp(opid)
        try {
            await API.mongoRunCommand(id, 'admin', JSON.stringify({ killOp: 1, op: opid }))
            toast.success(t('mongo.status.currentOps.killSent', { opid, defaultValue: `已发送终止操作请求 (OpID: ${opid})` }))
            void loadData()
        } catch (e) {
            toast.error(t('mongo.status.currentOps.killFail', { error: errorMessage(e), defaultValue: `终止操作失败: ${errorMessage(e)}` }))
        } finally {
            setKillingOp(null)
        }
    }

    const flattenedParams = useMemo(() => {
        if (!status) return []
        const list: { key: string; value: string; section: string }[] = []
        const walk = (obj: any, prefix = '', section = '') => {
            if (!obj || typeof obj !== 'object') return
            for (const [k, v] of Object.entries(obj)) {
                const fullKey = prefix ? `${prefix}.${k}` : k
                if (v && typeof v === 'object' && !Array.isArray(v)) {
                    walk(v, fullKey, section || k)
                } else {
                    list.push({
                        key: fullKey,
                        value: typeof v === 'object' ? JSON.stringify(v) : String(v),
                        section: section || k,
                    })
                }
            }
        }
        walk(status, '', '')
        return list
    }, [status])

    const filteredParams = useMemo(() => {
        if (!searchParam.trim()) return flattenedParams
        const q = searchParam.toLowerCase()
        return flattenedParams.filter((p) => p.key.toLowerCase().includes(q) || p.value.toLowerCase().includes(q))
    }, [flattenedParams, searchParam])

    const loadSlowQueries = useCallback(async () => {
        const reqId = ++slowReqIdRef.current
        setLoadingSlow(true)
        setSlowError('')
        try {
            const [prof, queries] = await Promise.all([
                API.mongoGetProfilingStatus(id, profilerDb).catch(() => null),
                API.mongoSlowQueries(id, profilerDb, 100).catch(() => [] as string[]),
            ])
            if (reqId !== slowReqIdRef.current) return
            setProfilerStatus(prof)
            if (prof?.was !== undefined) setEditLevel(Number(prof.was))
            if (prof?.slowms !== undefined) setEditSlowMs(Number(prof.slowms))
            setRawSlowQueries(queries || [])
        } catch (e: any) {
            if (reqId !== slowReqIdRef.current) return
            setSlowError(errorMessage(e))
        } finally {
            if (reqId === slowReqIdRef.current) setLoadingSlow(false)
        }
    }, [id, profilerDb])

    useEffect(() => {
        if (subTab === 'slowQueries') void loadSlowQueries()
    }, [subTab, loadSlowQueries])

    const handleSaveProfiler = async () => {
        setSavingProfiler(true)
        try {
            await API.mongoSetProfilingStatus(id, profilerDb, editLevel, editSlowMs)
            toast.success(
                t('mongo.status.slowQueries.profilerUpdated', {
                    db: profilerDb,
                    level: editLevel,
                    defaultValue: `已更新数据库 [${profilerDb}] 的 Profiling 级别为 Level ${editLevel}`,
                })
            )
            setProfilerModalOpen(false)
            void loadSlowQueries()
        } catch (e: any) {
            toast.error(errorMessage(e))
        } finally {
            setSavingProfiler(false)
        }
    }

    const parsedSlowQueries = useMemo((): ParsedSlowQuery[] => {
        return rawSlowQueries.map((str, idx) => {
            let obj: any = {}
            try {
                obj = JSON.parse(str)
            } catch {
                obj = { raw: str }
            }
            let cmdStr = ''
            if (obj.command) {
                try {
                    cmdStr = JSON.stringify(obj.command, null, 2)
                } catch {
                    cmdStr = String(obj.command)
                }
            }
            let tsStr = '-'
            if (obj.ts) {
                if (typeof obj.ts === 'object' && obj.ts.$date) tsStr = new Date(obj.ts.$date).toLocaleString()
                else tsStr = String(obj.ts)
            }
            return {
                key: idx,
                ts: tsStr,
                millis: Number(obj.millis) || 0,
                op: obj.op || '-',
                ns: obj.ns || '-',
                keysExamined: obj.keysExamined !== undefined ? obj.keysExamined : '-',
                docsExamined: obj.docsExamined !== undefined ? obj.docsExamined : '-',
                nreturned: obj.nreturned !== undefined ? obj.nreturned : '-',
                responseLength: obj.responseLength,
                client: obj.client || '-',
                commandSummary: cmdStr ? cmdStr.slice(0, 120) : '-',
                cmdStr,
                raw: str,
            }
        })
    }, [rawSlowQueries])

    const connCurrent = status?.connections?.current ?? client.activeConn ?? 0
    const connAvailable = status?.connections?.available ?? client.maxPoolSize ?? 0
    const memResident = Number(status?.mem?.resident) || 0
    const memVirtual = Number(status?.mem?.virtual) || 0
    const wtCacheUsed = Number(status?.wiredTiger?.cache?.['bytes currently in the cache']) || 0
    const opQuery = status?.opcounters?.query ?? 0
    const opInsert = status?.opcounters?.insert ?? 0
    const opUpdate = status?.opcounters?.update ?? 0
    const opDelete = status?.opcounters?.delete ?? 0
    const totalOps = opQuery + opInsert + opUpdate + opDelete

    return (
        <div className={s.statusWrap}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
                <Inline gap={10}>
                    <Segmented
                        size="sm"
                        value={subTab}
                        onValueChange={(v) => setSubTab(v as any)}
                        options={[
                            { label: t('mongo.status.subTabs.overview', '运行指标概览'), value: 'overview', icon: <Activity size={12} /> },
                            {
                                label: t('mongo.status.subTabs.currentOps', { count: currentOpsList.length, defaultValue: `实时操作进程 (${currentOpsList.length})` }),
                                value: 'currentOps',
                                icon: <Zap size={12} />,
                            },
                            {
                                label: t('mongo.status.subTabs.slowQueries', { count: parsedSlowQueries.length, defaultValue: `慢查询分析 (${parsedSlowQueries.length})` }),
                                value: 'slowQueries',
                                icon: <AlertTriangle size={12} />,
                            },
                            { label: t('mongo.status.subTabs.serverStatus', '系统参数检索'), value: 'serverStatus', icon: <Search size={12} /> },
                        ]}
                    />
                </Inline>

                <Inline gap={10}>
                    <Inline gap={6}>
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('postgres.status.autoRefresh', '自动刷新')}</span>
                        <Switch size="sm" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
                    </Inline>
                    <Button
                        size="sm"
                        variant="primary"
                        icon={<RotateCw size={12} />}
                        loading={busy || loadingSlow}
                        onClick={() => (subTab === 'slowQueries' ? void loadSlowQueries() : void loadData())}
                    >
                        {t('mongo.status.refresh', '刷新指标')}
                    </Button>
                </Inline>
            </div>
            {error && <DbNotice error={error} />}

            <div className={s.kpiRow}>
                <div className={s.kpiCard}>
                    <div className={s.kpiLabel}>
                        <span>{t('mongo.status.health.title', '服务健康度')}</span>
                        <RadioIcon size={13} style={{ color: health?.ok ? '#22c55e' : '#ef4444' }} />
                    </div>
                    <div className={s.kpiValue} style={{ color: health?.ok ? '#22c55e' : '#ef4444' }}>
                        {health ? (health.ok ? t('mongo.status.health.normal', '健康正常') : t('mongo.status.health.abnormal', '服务异常')) : '-'}
                    </div>
                    <div className={s.kpiSub}>
                        {t('mongo.status.health.latency', { latency: health?.latencyMs !== undefined ? `${health.latencyMs}` : '-', defaultValue: `延迟: ${health?.latencyMs !== undefined ? `${health.latencyMs}ms` : '-'}` })}
                    </div>
                </div>

                <div className={s.kpiCard}>
                    <div className={s.kpiLabel}>
                        <span>{t('mongo.status.health.activeConn', '活跃连接数')}</span>
                        <Server size={13} style={{ color: '#3b82f6' }} />
                    </div>
                    <div className={s.kpiValue}>{connCurrent}</div>
                    <div className={s.kpiSub}>{t('mongo.status.health.idleConn', { count: connAvailable, defaultValue: `可用空闲: ${connAvailable}` })}</div>
                </div>

                <div className={s.kpiCard}>
                    <div className={s.kpiLabel}>
                        <span>{t('mongo.status.health.memResident', '常驻内存 (Resident)')}</span>
                        <HardDrive size={13} style={{ color: '#eab308' }} />
                    </div>
                    <div className={s.kpiValue}>{memResident > 0 ? fmtMb(memResident) : wtCacheUsed > 0 ? formatBytes(wtCacheUsed) : '-'}</div>
                    <div className={s.kpiSub}>
                        {memVirtual > 0
                            ? t('mongo.status.health.memVirtual', { mem: fmtMb(memVirtual), defaultValue: `虚拟内存: ${fmtMb(memVirtual)}` })
                            : wtCacheUsed > 0
                                ? t('mongo.status.health.wtCache', { cache: formatBytes(wtCacheUsed), defaultValue: `WT 缓存: ${formatBytes(wtCacheUsed)}` })
                                : t('mongo.status.health.memVirtual', { mem: '-', defaultValue: '虚拟内存: -' })}
                    </div>
                </div>

                <div className={s.kpiCard}>
                    <div className={s.kpiLabel}>
                        <span>{t('mongo.status.health.topology', '拓扑与架构')}</span>
                        <Cpu size={13} style={{ color: '#8b5cf6' }} />
                    </div>
                    <div className={s.kpiValue} style={{ fontSize: 16 }}>{health?.topology || 'Standalone'}</div>
                    <div className={s.kpiSub}>
                        {t('mongo.status.health.version', { ver: health?.version || status?.version || '-', defaultValue: `版本: ${health?.version || status?.version || '-'}` })}
                    </div>
                </div>

                <div className={s.kpiCard}>
                    <div className={s.kpiLabel}>
                        <span>{t('mongo.status.health.opsTotal', '累计总操作')}</span>
                        <Zap size={13} style={{ color: '#ec4899' }} />
                    </div>
                    <div className={s.kpiValue}>{totalOps || client.ops || 0}</div>
                    <div className={s.kpiSub}>Q: {opQuery} · I: {opInsert} · U: {opUpdate} · D: {opDelete}</div>
                </div>

                <div className={s.kpiCard}>
                    <div className={s.kpiLabel}>
                        <span>{t('mongo.status.health.slowOps', '慢操作 (>100ms)')}</span>
                        <AlertTriangle size={13} style={{ color: client.slowOps ? '#f59e0b' : '#10b981' }} />
                    </div>
                    <div className={s.kpiValue} style={{ color: client.slowOps ? '#f59e0b' : undefined }}>{client.slowOps ?? 0}</div>
                    <div className={s.kpiSub}>
                        {t('mongo.status.health.slowFailures', { failures: client.failures ?? 0, avg: (client.avgMs ?? 0).toFixed(1), defaultValue: `失败数: ${client.failures ?? 0} · 均耗: ${(client.avgMs ?? 0).toFixed(1)}ms` })}
                    </div>
                </div>
            </div>

            {subTab === 'overview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {status && (
                        <div className={s.sectionBox}>
                            <div className={s.sectionHeader}>
                                <span>{t('mongo.status.overview.poolTitle', '连接池与全局状态')}</span>
                                <Tag tone="blue">{status.host}</Tag>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
                                <div>
                                    <h4 style={{ margin: '0 0 8px 0', fontSize: 12, color: 'var(--text-dim)' }}>{t('mongo.status.overview.connStatus', '连接状态 (Connections)')}</h4>
                                    <table className={s.kvTable}>
                                        <tbody>
                                            <tr><th>{t('mongo.status.overview.currentActive', '当前活跃 (current)')}</th><td>{String(status.connections?.current ?? client.activeConn ?? '-')}</td></tr>
                                            <tr><th>{t('mongo.status.overview.available', '可用余量 (available)')}</th><td>{String(status.connections?.available ?? client.maxPoolSize ?? '-')}</td></tr>
                                            <tr><th>{t('mongo.status.overview.totalCreated', '历史创建累计')}</th><td>{String(status.connections?.totalCreated ?? '-')}</td></tr>
                                            <tr><th>{t('mongo.status.overview.processName', '运行进程名称')}</th><td>{status.process || 'mongod'}</td></tr>
                                            <tr><th>{t('mongo.status.overview.uptime', '正常运行时间 (uptime)')}</th><td>{status.uptime ? `${Math.floor(status.uptime / 3600)}h ${Math.floor((status.uptime % 3600) / 60)}m` : '-'}</td></tr>
                                        </tbody>
                                    </table>
                                </div>
                                <div>
                                    <h4 style={{ margin: '0 0 8px 0', fontSize: 12, color: 'var(--text-dim)' }}>{t('mongo.status.overview.network', '网络吞吐 (Network)')}</h4>
                                    <table className={s.kvTable}>
                                        <tbody>
                                            <tr><th>{t('mongo.status.overview.bytesIn', '入站流量 (bytesIn)')}</th><td>{formatBytes(status.network?.bytesIn)}</td></tr>
                                            <tr><th>{t('mongo.status.overview.bytesOut', '出站流量 (bytesOut)')}</th><td>{formatBytes(status.network?.bytesOut)}</td></tr>
                                            <tr><th>{t('mongo.status.overview.numRequests', '请求总数 (numRequests)')}</th><td>{String(status.network?.numRequests ?? '-')}</td></tr>
                                            <tr><th>{t('mongo.status.overview.globalReadLock', '全局读锁')}</th><td>{String(status.globalLock?.currentQueue?.readers ?? 0)}</td></tr>
                                            <tr><th>{t('mongo.status.overview.globalWriteLock', '全局写锁')}</th><td>{String(status.globalLock?.currentQueue?.writers ?? 0)}</td></tr>
                                        </tbody>
                                    </table>
                                </div>
                                <div>
                                    <h4 style={{ margin: '0 0 8px 0', fontSize: 12, color: 'var(--text-dim)' }}>{t('mongo.status.overview.memEngine', '内存与引擎缓存 (Memory & Engine)')}</h4>
                                    <table className={s.kvTable}>
                                        <tbody>
                                            <tr><th>{t('mongo.status.overview.resident', '物理常驻 (Resident)')}</th><td>{fmtMb(status.mem?.resident)}</td></tr>
                                            <tr><th>{t('mongo.status.overview.virtual', '虚拟内存 (Virtual)')}</th><td>{fmtMb(status.mem?.virtual)}</td></tr>
                                            <tr><th>{t('mongo.status.overview.wtCacheUsed', 'WiredTiger 缓存已用')}</th><td>{formatBytes(status.wiredTiger?.cache?.['bytes currently in the cache'])}</td></tr>
                                            <tr><th>{t('mongo.status.overview.wtCacheMax', 'WiredTiger 缓存上限')}</th><td>{formatBytes(status.wiredTiger?.cache?.['maximum bytes configured'])}</td></tr>
                                            <tr><th>{t('mongo.status.overview.pageFaults', '缺页异常 (Page Faults)')}</th><td>{String(status.extra_info?.page_faults ?? '-')}</td></tr>
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    )}

                    {health?.hosts && health.hosts.length > 0 && (
                        <div className={s.sectionBox}>
                            <div className={s.sectionHeader}>
                                <span>{t('mongo.status.overview.clusterHosts', '集群成员主机 (Hosts)')}</span>
                                <Tag tone="purple">{health.setName || 'ReplicaSet'}</Tag>
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                {health.hosts.map((h) => (
                                    <Tag key={h} tone="blue" style={{ fontSize: 12, padding: '3px 8px' }}>{h}</Tag>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {subTab === 'currentOps' && (
                <MongoCurrentOpsSection currentOpsList={currentOpsList} killingOp={killingOp} onKillOp={handleKillOp} />
            )}

            {subTab === 'slowQueries' && (
                <MongoSlowQueriesSection
                    databases={databases}
                    profilerDb={profilerDb}
                    setProfilerDb={setProfilerDb}
                    profilerStatus={profilerStatus}
                    parsedSlowQueries={parsedSlowQueries}
                    loadingSlow={loadingSlow}
                    slowError={slowError}
                    onRefreshSlow={() => void loadSlowQueries()}
                    profilerModalOpen={profilerModalOpen}
                    setProfilerModalOpen={setProfilerModalOpen}
                    editLevel={editLevel}
                    setEditLevel={setEditLevel}
                    editSlowMs={editSlowMs}
                    setEditSlowMs={setEditSlowMs}
                    savingProfiler={savingProfiler}
                    onSaveProfiler={() => void handleSaveProfiler()}
                />
            )}

            {subTab === 'serverStatus' && (
                <MongoServerParamsSection searchParam={searchParam} setSearchParam={setSearchParam} filteredParams={filteredParams} />
            )}
        </div>
    )
}
