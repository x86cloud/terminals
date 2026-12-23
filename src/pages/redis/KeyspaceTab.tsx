import { useEffect, useRef, useState } from 'react'
import { Input, InputNumber, Button } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { subscribe } from '@/api'
import { RedisKeyspaceMessage, RedisSlowLogEntry } from '@/types'
import ks from '@/pages/redis/KeyspaceTab.module.less'

export default function KeyspaceTab({
    sessionId,
    active = true,
    visible = true,
    ksDb,
    setKsDb,
    ksEvent,
    setKsEvent,
    slowLogs,
    ksWatching,
    startKeyspace,
    stopKeyspace,
}: {
    sessionId: string
    active?: boolean
    visible?: boolean
    ksDb: number
    setKsDb: (v: number) => void
    ksEvent: string
    setKsEvent: (v: string) => void
    slowLogs: RedisSlowLogEntry[]
    ksWatching: boolean
    startKeyspace: () => Promise<void>
    stopKeyspace: () => Promise<void>
}) {
    const { t } = useTranslation('redis')
    const [ksMessages, setKsMessages] = useState<RedisKeyspaceMessage[]>([])
    const activeRef = useRef(active)
    activeRef.current = active
    const bufferRef = useRef<RedisKeyspaceMessage[]>([])

    useEffect(() => {
        setKsMessages([])
        bufferRef.current = []
        const off = subscribe('redis:keyspace:' + sessionId, (ev: any) => {
            try {
                const m = (typeof ev === 'string' ? JSON.parse(ev) : ev) as RedisKeyspaceMessage
                if (!activeRef.current) {
                    bufferRef.current = [m, ...bufferRef.current].slice(0, 200)
                    return
                }
                setKsMessages((prev) => [m, ...prev].slice(0, 200))
            } catch {
            }
        })
        return off
    }, [sessionId])

    useEffect(() => {
        if (active && bufferRef.current.length > 0) {
            const buffered = bufferRef.current
            bufferRef.current = []
            setKsMessages((prev) => [...buffered, ...prev].slice(0, 200))
        }
    }, [active])

    return (
        <div className={ks.panel} style={{ display: visible ? undefined : 'none' }}>
            <div className={ks.sectionCard}>
                <div className={ks.row} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>DB:</span>
                    <InputNumber size="sm" style={{ width: 60 }} min={0} value={ksDb} onValueChange={(v) => setKsDb(v ?? 0)} />
                    <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('keyspace.events', '事件:')}</span>
                    <Input size="sm" style={{ maxWidth: 220 }} placeholder="expired / set / del ..." value={ksEvent} onChange={(e) => setKsEvent(e.target.value)} />
                    <Button size="sm" variant="primary" onClick={startKeyspace}>{t('keyspace.startWatch', '开始监听')}</Button>
                    {ksWatching && (
                        <Button size="sm" variant="secondary" onClick={stopKeyspace}>{t('keyspace.stopWatch', '停止监听')}</Button>
                    )}
                </div>
            </div>
            <div className={ks.msgList}>
                {ksMessages.length === 0 && <div className={ks.redisEmpty}>{t('keyspace.noEvents', '暂无键事件（需 Redis 开启 notify-keyspace-events）')}</div>}
                {ksMessages.map((m, i) => (
                    <div key={i} className={ks.msgItem}>
                        <span className={ks.msgChan}>[{m.event}]</span>
                        <span className={ks.msgKey}>{m.key}</span>
                    </div>
                ))}
            </div>
            <div className={ks.subHead}>{t('keyspace.slowLogTitle', '慢查询日志（最近 20 条）')}</div>
            <div className={ks.msgList}>
                {slowLogs.length === 0 && <div className={ks.redisEmpty}>{t('keyspace.noSlowLogs', '暂无慢日志')}</div>}
                {slowLogs.map((s, i) => (
                    <div key={i} className={ks.msgItem}>
                        <span className={ks.msgChan}>{(s.duration / 1000).toFixed(2)}ms</span>
                        <span className={ks.msgPayload}>{s.command}</span>
                    </div>
                ))}
            </div>
        </div>
    )
}
