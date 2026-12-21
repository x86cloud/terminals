import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { DataTable, Button, Tag, Input, Switch, Tooltip, Popconfirm, Inline, Segmented, toast } from '@/components/ui'
import { RotateCw, Activity, HardDrive, ShieldCheck, Clock, Search, Copy, Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { copyText } from '@/utils'
import { useDbMonitor, metric } from '@/components/db/hooks/useDbMonitor'
import DbTrends from '@/components/db/DbTrends'
import { DbNotice } from '@/components/db/Workspace'
import { PgStatus, PgSession } from './postgresTypes'
import pg from './StatusPanel.module.less'

export default function StatusPanel({
    visible, connected,
    serverId,
    dbName,
    active = true,
}: {
    visible: boolean
    connected: boolean
    serverId: string
    dbName: string
    active?: boolean
}) {
    const { t } = useTranslation(['db', 'common'])
    const [autoRefresh, setAutoRefresh] = useState(false)
    const [searchUser, setSearchUser] = useState('')
    const [stateFilter, setStateFilter] = useState<'all' | 'active' | 'idle'>('all')
    const [copiedPid, setCopiedPid] = useState<number | null>(null)
    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => {
        return () => {
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
        }
    }, [])

    const { status, details: sessions = [], busy: loading, refresh: loadMetrics, history, error, detailError } = useDbMonitor({
        target: JSON.stringify([serverId, dbName]), active, visible, connected, interval: autoRefresh ? 3 : 0,
        core: (light): Promise<PgStatus> => API.postgresStatus(serverId, dbName, light),
        counters: st => ({
            connections: metric(st.activeConnections), count: metric(st.transactions),
            reset: st.statsReset, hit: metric(st.cacheHitRatio),
        }),
        details: (): Promise<PgSession[]> => API.postgresSessions(serverId, dbName),
    })

    const handleKill = async (pid: number, terminate = true) => {
        try {
            const ok = await API.postgresKillSession(serverId, dbName, pid, terminate)
            if (ok) {
                toast.success(terminate ? t('postgres.status.killTerminated', { pid }) : t('postgres.status.killCanceled', { pid }))
                void loadMetrics()
            } else {
                toast.warning(t('postgres.status.killWarn'))
            }
        } catch (e: any) {
            toast.error(t('postgres.status.opFail', { error: e.message || e }))
        }
    }

    const copySql = (pid: number, text: string) => {
        void copyText(text).then((ok) => {
            if (ok) {
                setCopiedPid(pid)
                if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
                copyTimerRef.current = setTimeout(() => setCopiedPid(null), 1500)
            }
        })
    }

    const activeCount = useMemo(() => sessions.filter((s) => s.state === 'active').length, [sessions])
    const idleCount = useMemo(() => sessions.filter((s) => s.state.includes('idle')).length, [sessions])

    const filteredSessions = useMemo(() => {
        return sessions.filter((s) => {
            if (stateFilter === 'active' && s.state !== 'active') return false
            if (stateFilter === 'idle' && !s.state.includes('idle')) return false
            if (!searchUser) return true
            const kw = searchUser.toLowerCase()
            return (
                (s.user || '').toLowerCase().includes(kw) ||
                String(s.pid).includes(kw) ||
                (s.state || '').toLowerCase().includes(kw) ||
                (s.query || '').toLowerCase().includes(kw) ||
                (s.clientAddr || '').toLowerCase().includes(kw)
            )
        })
    }, [sessions, stateFilter, searchUser])

    return (
        <div className={pg.statusWrap}>
            <DbTrends history={history} busy={loading} error={error} extra={<>
                <span>{t('postgres.status.diskUsage')} <b>{status?.databaseSize || '—'}</b></span>
                <span>{t('postgres.status.uptime')} <b>{status?.uptime || '—'}</b></span>
                <span>max_connections <b>{status?.maxConnections ?? '—'}</b></span>
            </>} />
            {detailError && <DbNotice error={detailError} />}

            {/* 会话与活动监控 (pg_stat_activity) */}
            <div className={pg.sessionSection}>
                <div className={pg.sessionHead}>
                    <span className={pg.sectionTitle}>
                        {t('postgres.status.sessionTitle', { count: sessions.length })}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <Segmented
                            size="sm"
                            value={stateFilter}
                            onValueChange={(v) => setStateFilter(v as any)}
                            options={[
                                { label: t('postgres.status.allCount', { count: sessions.length }), value: 'all' },
                                { label: t('postgres.status.activeCount', { count: activeCount }), value: 'active' },
                                { label: t('postgres.status.idleCount', { count: idleCount }), value: 'idle' },
                            ]}
                        />

                        <Input
                            size="sm"
                            placeholder={t('postgres.status.searchPlaceholder')}
                            value={searchUser}
                            allowClear
                            prefix={<Search size={12} style={{ color: 'var(--text-dim)' }} />}
                            style={{ width: 220 }}
                            onChange={(e) => setSearchUser(e.target.value)}
                        />

                        <Inline gap={6}>
                            <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('postgres.status.autoRefresh')}</span>
                            <Switch size="sm" checked={autoRefresh} onCheckedChange={setAutoRefresh} />
                        </Inline>

                        <Tooltip content={t('postgres.status.manualRefresh')}>
                            <Button
                                size="sm"
                                icon={<RotateCw size={13} />}
                                loading={loading}
                                onClick={loadMetrics}
                            />
                        </Tooltip>
                    </div>
                </div>

                <div className={pg.tableWrap}>
                    <DataTable
                        size="sm"
                        dataSource={filteredSessions}
                        rowKey="pid"
                        scroll={{ x: 950 }}
                        pagination={{ pageSize: 20, showSizeChanger: true, pageSizeOptions: ['20', '50', '100'] }}
                        columns={[
                            { title: t('postgres.status.colPid'), dataIndex: 'pid', width: 80 },
                            {
                                title: t('postgres.status.colUser'),
                                dataIndex: 'user',
                                width: 100,
                                render: (u) => <strong>{u}</strong>,
                            },
                            {
                                title: t('postgres.status.colClientAddr'),
                                width: 140,
                                render: (_, r: PgSession) => r.clientAddr ? (r.clientAddr + ':' + r.clientPort) : t('postgres.status.localInternal'),
                            },
                            {
                                title: t('postgres.status.colState'),
                                dataIndex: 'state',
                                width: 120,
                                render: (st) => {
                                    const tone =
                                        st === 'active'
                                            ? 'green'
                                            : st === 'idle in transaction'
                                            ? 'orange'
                                            : 'default'
                                    return <Tag tone={tone}>{st || '-'}</Tag>
                                },
                            },
                            {
                                title: t('postgres.status.colDuration'),
                                dataIndex: 'durationSec',
                                width: 90,
                                render: (sec) => (sec > 5 ? <Tag tone="error">{sec}s</Tag> : (sec + 's')),
                            },
                            {
                                title: t('postgres.status.colWaitEvent'),
                                width: 140,
                                render: (_, r: PgSession) =>
                                    r.waitEvent ? ((r.waitEventType ? (r.waitEventType + ': ') : '') + r.waitEvent) : '-',
                            },
                            {
                                title: t('postgres.status.colQuery'),
                                dataIndex: 'query',
                                ellipsis: true,
                                render: (q, r: PgSession) => (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
                                        <span style={{ fontFamily: 'monospace', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                                            {q || '-'}
                                        </span>
                                        {q && (
                                            <Tooltip content={t('postgres.status.copySql')}>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    style={{ width: 20, height: 20, padding: 0, flexShrink: 0 }}
                                                    icon={copiedPid === r.pid ? <Check size={11} color="#52c41a" /> : <Copy size={11} />}
                                                    onClick={() => copySql(r.pid, q)}
                                                />
                                            </Tooltip>
                                        )}
                                    </div>
                                ),
                            },
                            {
                                title: t('postgres.status.colAction'),
                                width: 120,
                                render: (_, r: PgSession) => (
                                    <Inline gap={6}>
                                        <Popconfirm
                                            title={t('postgres.status.cancelConfirm')}
                                            onConfirm={() => handleKill(r.pid, false)}
                                        >
                                            <Button size="sm" variant="link" style={{ padding: 0 }}>
                                                {t('postgres.status.cancel')}
                                            </Button>
                                        </Popconfirm>
                                        <Popconfirm
                                            title={t('postgres.status.terminateConfirm')}
                                            danger
                                            onConfirm={() => handleKill(r.pid, true)}
                                        >
                                            <Button size="sm" variant="danger-ghost" style={{ padding: 0 }}>
                                                {t('postgres.status.terminate')}
                                            </Button>
                                        </Popconfirm>
                                    </Inline>
                                ),
                            },
                        ]}
                    />
                </div>
            </div>
        </div>
    )
}
