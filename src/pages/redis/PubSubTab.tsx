import { useEffect, useRef, useState } from 'react'
import { Input, Button, Tag } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { subscribe } from '@/api'
import { RedisPubsubMessage } from '@/types'
import ps from '@/pages/redis/PubSubTab.module.less'

export default function PubSubTab({
    sessionId,
    active = true,
    visible = true,
    psChannel,
    setPsChannel,
    psPattern,
    setPsPattern,
    psPayload,
    setPsPayload,
    psSubs,
    doSubscribe,
    doPSubscribe,
    doPublish,
    doUnsub,
}: {
    sessionId: string
    active?: boolean
    visible?: boolean
    psChannel: string
    setPsChannel: (v: string) => void
    psPattern: string
    setPsPattern: (v: string) => void
    psPayload: string
    setPsPayload: (v: string) => void
    psSubs: string[]
    doSubscribe: () => Promise<void>
    doPSubscribe: () => Promise<void>
    doPublish: () => Promise<void>
    doUnsub: (ch: string) => Promise<void>
}) {
    const { t } = useTranslation('redis')
    const [psMessages, setPsMessages] = useState<RedisPubsubMessage[]>([])
    const activeRef = useRef(active)
    activeRef.current = active
    const bufferRef = useRef<RedisPubsubMessage[]>([])

    useEffect(() => {
        setPsMessages([])
        bufferRef.current = []
        const off = subscribe('redis:pubsub:' + sessionId, (ev: any) => {
            try {
                const m = (typeof ev === 'string' ? JSON.parse(ev) : ev) as RedisPubsubMessage
                if (!activeRef.current) {
                    bufferRef.current = [m, ...bufferRef.current].slice(0, 200)
                    return
                }
                setPsMessages((prev) => [m, ...prev].slice(0, 200))
            } catch {
            }
        })
        return off
    }, [sessionId])

    useEffect(() => {
        if (active && bufferRef.current.length > 0) {
            const buffered = bufferRef.current
            bufferRef.current = []
            setPsMessages((prev) => [...buffered, ...prev].slice(0, 200))
        }
    }, [active])

    return (
        <div className={ps.panel} style={{ display: visible ? undefined : 'none' }}>
            <div className={ps.sectionCard}>
                <div className={ps.row} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Input
                        size="sm"
                        style={{ maxWidth: 220 }}
                        placeholder={t('pubsub.channelPlaceholder', '频道名称 (Channel)')}
                        value={psChannel}
                        onChange={(e) => setPsChannel(e.target.value)}
                    />
                    <Button size="sm" variant="primary" onClick={doSubscribe}>{t('pubsub.subscribe', '订阅')}</Button>
                    <Input
                        size="sm"
                        style={{ maxWidth: 280 }}
                        placeholder={t('pubsub.payloadPlaceholder', '消息内容 (Payload)')}
                        value={psPayload}
                        onChange={(e) => setPsPayload(e.target.value)}
                        onPressEnter={doPublish}
                    />
                    <Button size="sm" onClick={doPublish}>{t('pubsub.publish', '发布')}</Button>
                </div>
                <div className={ps.row} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <Input
                        size="sm"
                        style={{ maxWidth: 260 }}
                        placeholder={t('pubsub.patternPlaceholder', '模式 (如 news.*)')}
                        value={psPattern}
                        onChange={(e) => setPsPattern(e.target.value)}
                    />
                    <Button size="sm" onClick={doPSubscribe}>{t('pubsub.psubscribe', '模式订阅')}</Button>
                </div>
                <div className={ps.subs} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('pubsub.currentSubs', '当前订阅:')}</span>
                    {psSubs.length === 0 ? <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('pubsub.none', '无')}</span> : psSubs.map((s) => (
                        <Tag
                            key={s}
                            closable
                            tone="primary"
                            onClose={(e) => {
                                e.preventDefault()
                                void doUnsub(s)
                            }}
                        >
                            {s.startsWith('~') ? `P: ${s.slice(1)}` : s}
                        </Tag>
                    ))}
                </div>
            </div>
            <div className={ps.msgList}>
                {psMessages.length === 0 && <div className={ps.redisEmpty}>{t('pubsub.noMsgs', '暂无消息')}</div>}
                {psMessages.map((m, i) => (
                    <div key={i} className={ps.msgItem}>
                        <span className={ps.msgChan}>[{m.channel}]</span>
                        <span className={ps.msgPayload}>{m.payload}</span>
                    </div>
                ))}
            </div>
        </div>
    )
}
