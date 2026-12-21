import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    Input,
    Select,
    Button,
    Checkbox,
    Segmented,
    toast,
    Popover,
} from '@/components/ui'
import {
    Radio,
    ArrowDownLeft, ArrowUpRight, ArrowDown, AlertCircle,
    Send,
    Plus,
    Trash2,
    X,
    Search,
    Copy,
    Check,
    ChevronDown,
    ChevronRight,
    ChevronUp,
    ChevronsDownUp,
    ChevronsUpDown,
    Sparkles,
    Minimize2,
    Inbox,
    Filter,
    Layers,
    Info,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API, subscribe } from '@/api'
import CodeEditor from '@/components/CodeEditor'
import { errorMessage, copyText, formatBytes } from '@/utils'
import { MqttMessage, MqttSessionInfo, MqttSubscription } from '@/types'
import m from '@/pages/mqtt/MqttClient.module.less'

interface Props {
    session: MqttSessionInfo
    onClose: () => void
    active?: boolean
}

function fmtTime(ts: number) {
    const d = new Date(ts)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
}

/**
 * Matches a concrete MQTT topic against a subscription filter supporting `+` and `#` wildcards
 * according to MQTT spec (including `$`-prefixed system topic isolation).
 */
function matchMqttTopic(filter: string, topic: string): boolean {
    if (filter === topic) return true
    if (!filter || !topic) return false
    if (topic.startsWith('$') && (filter.startsWith('+') || filter.startsWith('#'))) {
        return false
    }
    const fParts = filter.split('/')
    const tParts = topic.split('/')
    for (let i = 0; i < fParts.length; i++) {
        const fp = fParts[i]
        if (fp === '#') {
            return i === fParts.length - 1
        }
        if (i >= tParts.length) return false
        if (fp === '+') continue
        if (fp !== tParts[i]) return false
    }
    return tParts.length === fParts.length
}

const TOPIC_PALETTE = [
    '#3b82f6',
    '#10b981',
    '#8b5cf6',
    '#f59e0b',
    '#ec4899',
    '#06b6d4',
    '#6366f1',
    '#14b8a6',
    '#f97316',
]

function getTopicColor(topic: string) {
    let hash = 0
    for (let i = 0; i < topic.length; i++) {
        hash = (hash << 5) - hash + topic.charCodeAt(i)
        hash |= 0
    }
    const idx = Math.abs(hash) % TOPIC_PALETTE.length
    return TOPIC_PALETTE[idx]
}

const MAX_MESSAGES = 1000
const DISPLAY_LIMIT = 150
const qosOptions = [0, 1, 2].map(value => ({ value, label: 'QoS ' + value }))

interface MessageProps {
    msg: MqttMessage
    collapsed: boolean
    copied: boolean
    topicColor?: string
    toggleMsgCollapse: (id: string) => void
    copyPayload: (payload: string, id: string) => void
    fillToPublish: (topic: string, payload: string) => void
    setFilterTopic: (topic: string) => void
}

// Keep message rendering independent of keystrokes in the publish editor.
const MessageRow = memo(function MessageRow({
    msg, collapsed, copied, topicColor, toggleMsgCollapse, copyPayload, fillToPublish, setFilterTopic,
}: MessageProps) {
    const { t } = useTranslation('server')
    const id = msg.id!
    const incoming = msg.dir === 'in'
    const copyLabel = t(copied ? 'mqtt.client.copied' : 'mqtt.client.copyPayload')
    const [formatted, setFormatted] = useState<string | null>(null)
    const toggleJson = () => {
        if (formatted !== null) {
            setFormatted(null)
            return
        }
        try {
            setFormatted(JSON.stringify(JSON.parse(msg.payload), null, 2))
        } catch {
            toast.warning(t('mqtt.client.invalidJson'))
        }
    }

    return (
        <article className={m.message} data-dir={msg.dir}>
            <div className={m.msgHead}>
                <button type="button" className={m.summary} aria-expanded={!collapsed}
                    onClick={() => toggleMsgCollapse(id)} title={msg.topic}>
                    {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <span className={m.direction}>
                        {incoming ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
                        {t(incoming ? 'mqtt.client.incomingTag' : 'mqtt.client.outgoingTag')}
                    </span>
                    <i className={m.topicDot} style={{background: topicColor}} />
                    <span className={m.topicName}>{msg.topic}</span>
                    <span className={m.qos}>QoS {msg.qos}</span>
                    {msg.retained && <span className={m.retained}>Retain</span>}
                    {collapsed && <span className={m.preview}>{msg.payload.slice(0, 100)}</span>}
                </button>
                <div className={m.messageActions}>
                    {!collapsed && /^\s*[[{]/.test(msg.payload) && (
                        <button type="button" className={m.jsonToggle} aria-pressed={formatted !== null}
                            title={t(formatted === null ? 'mqtt.client.prettyPreview' : 'mqtt.client.rawPreview')}
                            onClick={toggleJson}>JSON</button>
                    )}
                    <Button size="sm" variant="ghost" aria-label={copyLabel} title={copyLabel}
                        icon={copied ? <Check size={13} color="var(--ok)" /> : <Copy size={13} />}
                        onClick={() => copyPayload(msg.payload, id)} />
                    <Button size="sm" variant="ghost" icon={<Send size={13} />}
                        title={t('mqtt.client.publishThisTopic')} aria-label={t('mqtt.client.publishThisTopic')}
                        onClick={() => fillToPublish(msg.topic, msg.payload)} />
                    <Button size="sm" variant="ghost" icon={<Filter size={13} />}
                        title={t('mqtt.client.onlyThisTopic')} aria-label={t('mqtt.client.onlyThisTopic')}
                        onClick={() => setFilterTopic(msg.topic)} />
                </div>
                <time>{fmtTime(msg.ts)}</time>
            </div>
            {!collapsed && <pre className={m.payload}>{formatted ?? (msg.payload || <em>{t('mqtt.client.emptyPayload')}</em>)}</pre>}
        </article>
    )
})

export default function MqttClient({ session, onClose, active = true }: Props) {
    const activeRef = useRef(active)
    activeRef.current = active
    const { t } = useTranslation(['server', 'common'])
    const [subs, setSubs] = useState<MqttSubscription[]>([])
    const [messages, setMessages] = useState<MqttMessage[]>([])
    const [subTopic, setSubTopic] = useState('')
    const [subQos, setSubQos] = useState<number>(0)
    const [showAddSub, setShowAddSub] = useState(false)

    const [pubTopic, setPubTopic] = useState('')
    const [pubPayload, setPubPayload] = useState('{\n  "msg": "hello mqtt",\n  "time": ' + Date.now() + '\n}')
    const [pubQos, setPubQos] = useState<number>(0)
    const [pubRetained, setPubRetained] = useState(false)
    const [publishDockExpanded, setPublishDockExpanded] = useState(true)
    const [defaultCollapsed, setDefaultCollapsed] = useState(false)
    const [toggledFoldIds, setToggledFoldIds] = useState<Set<string>>(() => new Set())

    const toggleMsgCollapse = useCallback((msgId: string) => {
        setToggledFoldIds((prev) => {
            const next = new Set(prev)
            if (next.has(msgId)) next.delete(msgId)
            else next.add(msgId)
            return next
        })
    }, [])

    // Message Filtering
    const [dirFilter, setDirFilter] = useState<'all' | 'in' | 'out'>('all')
    const [filterTopic, setFilterTopic] = useState<string>('')
    const [searchKeyword, setSearchKeyword] = useState<string>('')
    const [autoScroll, setAutoScroll] = useState<boolean>(true)

    // Copying state feedback
    const [copiedId, setCopiedId] = useState<string | null>(null)

    const [status, setStatus] = useState<{ connected: boolean; error?: string }>({
        connected: session.connected,
    })
    const [busy, setBusy] = useState<'sub' | 'publish' | 'unsub' | null>(null)
    const [error, setError] = useState('')
    const logRef = useRef<HTMLDivElement>(null)


    // Message batching buffer & sequencer
    const msgSeqRef = useRef(0)
    const msgBufferRef = useRef<MqttMessage[]>([])
    const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const flushMessages = useCallback(() => {
        if (msgBufferRef.current.length === 0) return
        const chunk = msgBufferRef.current
        msgBufferRef.current = []
        setMessages((prev) => {
            const next = prev.concat(chunk)
            return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next
        })
    }, [])

    useEffect(() => {
        setStatus({ connected: session.connected })
    }, [session.connected, session.id])

    const reloadSubs = useCallback(async () => {
        try {
            const list = await API.mqttSubscriptions(session.id)
            setSubs(list || [])
        } catch (e) {
            setError(errorMessage(e))
        }
    }, [session.id])

    useEffect(() => {
        reloadSubs()
        const offMsg = subscribe(`mqtt:message:${session.id}`, (data: any) => {
            const ts = data.ts || Date.now()
            msgBufferRef.current.push({
                id: `${ts}-${++msgSeqRef.current}`,
                dir: 'in',
                topic: data.topic,
                payload: data.payload,
                qos: data.qos,
                retained: !!data.retained,
                ts,
            })
            if (msgBufferRef.current.length > MAX_MESSAGES) {
                msgBufferRef.current = msgBufferRef.current.slice(msgBufferRef.current.length - MAX_MESSAGES)
            }
            if (activeRef.current && !flushTimerRef.current) {
                flushTimerRef.current = setTimeout(() => {
                    flushTimerRef.current = null
                    flushMessages()
                }, 50)
            }
        })
        const offStatus = subscribe(`mqtt:status:${session.id}`, (data: any) => {
            setStatus({ connected: !!data.connected, error: data.error || data.reason })
        })
        return () => {
            offMsg()
            offStatus()
            if (flushTimerRef.current) {
                clearTimeout(flushTimerRef.current)
                flushTimerRef.current = null
            }
        }
    }, [session.id, reloadSubs, flushMessages])

    useEffect(() => {
        if (active && msgBufferRef.current.length > 0) {
            flushMessages()
        }
    }, [active, flushMessages])

    // Stats & subscription message counts (supports + / # wildcards)
    const { totalIn, totalOut, topicCounts } = useMemo(() => {
        let inCount = 0
        let outCount = 0
        const counts: Record<string, number> = Object.create(null)
        for (let j = 0; j < subs.length; j++) {
            counts[subs[j].topic] = 0
        }
        for (let i = 0; i < messages.length; i++) {
            const msgItem = messages[i]
            if (msgItem.dir === 'in') inCount++
            else if (msgItem.dir === 'out') outCount++
            for (let j = 0; j < subs.length; j++) {
                const subTopic = subs[j].topic
                if (matchMqttTopic(subTopic, msgItem.topic)) {
                    counts[subTopic] = (counts[subTopic] || 0) + 1
                }
            }
        }
        return { totalIn: inCount, totalOut: outCount, topicCounts: counts }
    }, [messages, subs])

    // Filtered messages
    const filteredMessages = useMemo(() => {
        const rawKw = searchKeyword.trim()
        const kw = rawKw.toLowerCase()
        const hasWildcard = rawKw.includes('+') || rawKw.includes('#')
        if (dirFilter === 'all' && !filterTopic && !kw) return messages
        return messages.filter((msg) => {
            if (dirFilter !== 'all' && msg.dir !== dirFilter) return false
            if (filterTopic && !matchMqttTopic(filterTopic, msg.topic)) return false
            if (kw) {
                if (hasWildcard && matchMqttTopic(rawKw, msg.topic)) return true
                const matchTopic = msg.topic.toLowerCase().includes(kw)
                const matchPayload = msg.payload.toLowerCase().includes(kw)
                if (!matchTopic && !matchPayload) return false
            }
            return true
        })
    }, [messages, dirFilter, filterTopic, searchKeyword])

    // Display sliding window (limit DOM elements to latest 150 items)
    const displayedMessages = useMemo(() => {
        if (filteredMessages.length <= DISPLAY_LIMIT) {
            return filteredMessages
        }
        return filteredMessages.slice(filteredMessages.length - DISPLAY_LIMIT)
    }, [filteredMessages])

    const latestId = displayedMessages[displayedMessages.length - 1]?.id
    useEffect(() => {
        if (!autoScroll || !active) return
        const frame = requestAnimationFrame(() => {
            const log = logRef.current
            if (log) log.scrollTop = log.scrollHeight
        })
        return () => cancelAnimationFrame(frame)
    }, [latestId, autoScroll, active, publishDockExpanded, defaultCollapsed])

    const topicColors = useMemo(() => {
        const colors = new Map<string, string>()
        for (const { topic } of displayedMessages) {
            if (colors.has(topic)) continue
            const source = subs.find(sub => matchMqttTopic(sub.topic, topic))
            colors.set(topic, getTopicColor(source?.topic ?? topic))
        }
        return colors
    }, [displayedMessages, subs])

    const payloadSize = useMemo(() => new Blob([pubPayload]).size, [pubPayload])
    const endpoint = session.host + ':' + session.port
    const filtering = !!(filterTopic || searchKeyword.trim() || dirFilter !== 'all')
    const foldLabel = t(defaultCollapsed ? 'mqtt.client.expandAll' : 'mqtt.client.collapseAll')
    const resetFilters = () => {
        setSearchKeyword('')
        setDirFilter('all')
        setFilterTopic('')
    }

    // Actions
    const doSubscribe = async () => {
        if (busy || !status.connected) return
        const tTopic = subTopic.trim()
        if (!tTopic) {
            setError(t('mqtt.client.inputSubTopicReq'))
            return
        }
        setBusy('sub')
        setError('')
        try {
            await API.mqttSubscribe(session.id, tTopic, subQos)
            await reloadSubs()
            setSubTopic('')
            setShowAddSub(false)
        } catch (e) {
            setError(errorMessage(e))
        } finally {
            setBusy(null)
        }
    }

    const doUnsubscribe = async (topic: string) => {
        setBusy('unsub')
        setError('')
        try {
            await API.mqttUnsubscribe(session.id, topic)
            if (filterTopic === topic) setFilterTopic('')
            await reloadSubs()
        } catch (e) {
            setError(errorMessage(e))
        } finally {
            setBusy(null)
        }
    }

    const doPublish = useCallback(async () => {
        if (busy || !status.connected) return
        const tTopic = pubTopic.trim()
        if (/[+#]/.test(tTopic)) {
            setError(t('mqtt.client.wildcardPublish'))
            return
        }
        if (!tTopic) {
            setError(t('mqtt.client.inputPubTopicReq'))
            return
        }
        setBusy('publish')
        setError('')
        try {
            await API.mqttPublish(session.id, tTopic, pubPayload, pubQos, pubRetained)
            const now = Date.now()
            setMessages((prev) => {
                const next = prev.concat({
                    id: `${now}-${++msgSeqRef.current}`,
                    dir: 'out',
                    topic: tTopic,
                    payload: pubPayload,
                    qos: pubQos,
                    retained: pubRetained,
                    ts: now,
                })
                return next.length > MAX_MESSAGES ? next.slice(next.length - MAX_MESSAGES) : next
            })
        } catch (e) {
            setError(errorMessage(e))
        } finally {
            setBusy(null)
        }
    }, [busy, status.connected, pubTopic, pubPayload, pubQos, pubRetained, session.id, t])

    // JSON Formatters
    const beautifyJson = () => {
        try {
            setError('')
            const obj = JSON.parse(pubPayload)
            setPubPayload(JSON.stringify(obj, null, 2))
        } catch (e) {
            setError(t('mqtt.client.invalidJson'))
        }
    }

    const minifyJson = () => {
        try {
            setError('')
            const obj = JSON.parse(pubPayload)
            setPubPayload(JSON.stringify(obj))
        } catch (e) {
            setError(t('mqtt.client.invalidJson'))
        }
    }

    const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    useEffect(() => () => {
        if (copyTimer.current) clearTimeout(copyTimer.current)
    }, [])
    const copyPayload = useCallback(async (payload: string, id: string) => {
        if (await copyText(payload)) {
            setCopiedId(id)
            if (copyTimer.current) clearTimeout(copyTimer.current)
            copyTimer.current = setTimeout(() => setCopiedId(null), 1500)
        }
    }, [])

    const fillToPublish = useCallback((topic: string, payload?: string) => {
        setPubTopic(topic)
        if (payload !== undefined) setPubPayload(payload)
        setPublishDockExpanded(true)
    }, [])

    return (
        <div className={m.mqttPane}>
            <aside className={m.mqttSide}>
                <div className={m.connHeader}>
                    <span className={m.brokerIcon}><Radio size={19} /></span>
                    <div className={m.broker}>
                        <strong title={endpoint}>{session.title || endpoint}</strong>
                        <span className={m.status} data-connected={status.connected}>
                            {status.connected ? t('mqtt.client.connected') : t('mqtt.client.disconnected')}
                        </span>
                    </div>
                    <Popover trigger="click" placement="bottom-start" title={t('mqtt.client.connInfo')}
                        content={<dl className={m.details}>
                            <dt>Broker</dt><dd>{endpoint}</dd>
                            <dt>Client ID</dt><dd>{session.clientId || 'auto'}</dd>
                            {session.username && <><dt>{t('common:username')}</dt><dd>{session.username}</dd></>}
                        </dl>}>
                        <Button size="sm" variant="ghost" icon={<Info size={15} />} aria-label={t('mqtt.client.connInfo')} />
                    </Popover>
                </div>

                <div className={m.subHeader}>
                    <strong>{t('mqtt.client.subList')}</strong>
                    <span>{subs.length}</span>
                    <Button size="sm" variant={showAddSub ? 'ghost' : 'primary'}
                        icon={showAddSub ? <ChevronUp size={14} /> : <Plus size={14} />}
                        aria-expanded={showAddSub}
                        onClick={() => setShowAddSub(!showAddSub)}>
                        {showAddSub ? t('mqtt.client.collapse') : t('mqtt.client.subscribe')}
                    </Button>
                </div>
                {showAddSub && (
                    <div className={m.subForm} onKeyDown={e => { if (e.key === 'Escape') setShowAddSub(false) }}>
                        <Input size="sm" placeholder={t('mqtt.client.subPlaceholder')} value={subTopic}
                            onValueChange={setSubTopic} onPressEnter={doSubscribe} autoFocus />
                        <div>
                            <Select size="sm" style={{flex: 1}} value={subQos} onValueChange={setSubQos} options={qosOptions} />
                            <Button size="sm" variant="primary" loading={busy === 'sub'}
                                disabled={!subTopic.trim() || !status.connected || !!busy} onClick={doSubscribe}>
                                {t('mqtt.client.confirmSub')}
                            </Button>
                        </div>
                    </div>
                )}
                <div className={m.subList}>
                    {subs.length === 0 && !showAddSub && (
                        <div className={m.noSubs}>
                            <Inbox size={24} />
                            <strong>{t('mqtt.client.noSubs')}</strong>
                            <span>{t('mqtt.client.noSubsHint')}</span>
                        </div>
                    )}
                    {subs.length > 0 && (
                        <button type="button" className={m.allTopics} aria-pressed={!filterTopic} onClick={() => setFilterTopic('')}>
                            <Layers size={15} />{t('mqtt.client.allTopics')}<span>{messages.length}</span>
                        </button>
                    )}
                    {subs.map(s => (
                        <div key={s.topic} className={m.subItem} data-active={filterTopic === s.topic}>
                            <button type="button" className={m.subSelect}
                                onClick={() => setFilterTopic(filterTopic === s.topic ? '' : s.topic)}
                                aria-pressed={filterTopic === s.topic}
                                title={s.topic + '\n' + t(filterTopic === s.topic ? 'mqtt.client.clearFilterHint' : 'mqtt.client.filterTopicHint')}>
                                <i className={m.topicDot} style={{background: getTopicColor(s.topic)}} />
                                <span className={m.topicName}>{s.topic}</span>
                                <span className={m.subDetails}>QoS {s.qos} · {t('mqtt.client.messagesCount', {count: topicCounts[s.topic] || 0})}</span>
                            </button>
                            <div className={m.subActions}>
                                {!/[+#]/.test(s.topic) && (
                                    <Button size="sm" variant="ghost" icon={<Send size={13} />}
                                        title={t('mqtt.client.quickPublish')} aria-label={t('mqtt.client.quickPublish')}
                                        onClick={() => fillToPublish(s.topic)} />
                                )}
                                <Button size="sm" variant="danger-ghost" icon={<Trash2 size={13} />}
                                    title={t('mqtt.client.unsubscribe')} aria-label={t('mqtt.client.unsubscribe')}
                                    disabled={!!busy || !status.connected} onClick={() => doUnsubscribe(s.topic)} />
                            </div>
                        </div>
                    ))}
                </div>
                <div className={m.endpoint} title={endpoint}>{endpoint}</div>
            </aside>

            <main className={m.mqttMain}>
                <div className={m.streamToolbar}>
                    <Segmented
                        size="sm"
                        value={dirFilter}
                        onValueChange={setDirFilter}
                        options={[
                            {label:t('mqtt.client.allMessages', {count:messages.length}), value:'all'},
                            {icon:<ArrowDownLeft size={14} color="var(--ok-text)" />, label:t('mqtt.client.incomingMessages', {count:totalIn}), value:'in'},
                            {icon:<ArrowUpRight size={14} color="var(--accent)" />, label:t('mqtt.client.outgoingMessages', {count:totalOut}), value:'out'},
                        ]}
                    />
                    <Input className={m.search} size="sm" prefix={<Search size={14} />}
                        placeholder={t('mqtt.client.searchPlaceholder')} aria-label={t('mqtt.client.searchPlaceholder')}
                        value={searchKeyword} onValueChange={setSearchKeyword} allowClear
                        onKeyDown={e => { if (e.key === 'Escape') setSearchKeyword('') }} />
                    <div className={m.controls}>
                        <Checkbox checked={autoScroll} onCheckedChange={setAutoScroll}>
                            {t('mqtt.client.autoScroll')}
                        </Checkbox>
                        <Button size="sm" variant="ghost" aria-label={foldLabel} title={foldLabel}
                            icon={defaultCollapsed ? <ChevronsUpDown size={15} /> : <ChevronsDownUp size={15} />}
                            disabled={!messages.length} onClick={() => {
                                setDefaultCollapsed(!defaultCollapsed)
                                setToggledFoldIds(new Set())
                            }} />
                        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />}
                            disabled={!messages.length} title={t('mqtt.client.clearStream')} aria-label={t('mqtt.client.clearStream')}
                            onClick={() => {
                                msgBufferRef.current = []
                                if (flushTimerRef.current) clearTimeout(flushTimerRef.current)
                                flushTimerRef.current = null
                                setToggledFoldIds(new Set())
                                setMessages([])
                            }} />
                        <Button size="sm" variant="ghost" icon={<X size={16} />} onClick={onClose}
                            title={t('mqtt.client.closeClient')} aria-label={t('mqtt.client.closeClient')} />
                    </div>
                </div>
                {filtering && (
                    <div className={m.filterBar}>
                        <Filter size={13} />
                        {filterTopic && <button title={filterTopic} onClick={() => setFilterTopic('')}>
                            <span>{filterTopic}</span><X size={12} />
                        </button>}
                        <span>{t('mqtt.client.matched', { count:filteredMessages.length, total:messages.length })}</span>
                        <Button size="sm" variant="link" onClick={resetFilters}>{t('mqtt.client.reset')}</Button>
                    </div>
                )}
                {(error || status.error) && (
                    <div className={m.errorBar} role="alert">
                        <AlertCircle size={15} /><span>{error || status.error}</span>
                        {error && <Button size="sm" variant="ghost" icon={<X size={14} />} aria-label={t('common:close')} onClick={() => setError('')} />}
                    </div>
                )}
                <div className={m.stream}>
                    <div className={m.streamBody} ref={logRef}
                        onWheel={e => { if (e.deltaY < 0 && e.currentTarget.scrollTop > 0) setAutoScroll(false) }}>
                        {filteredMessages.length === 0 && (
                            <div className={m.emptyStream}>
                                <span><Inbox size={25} /></span>
                                <strong>{t(filtering ? 'mqtt.client.emptyMatchTitle' : 'mqtt.client.emptyLiveTitle')}</strong>
                                <p>{t(filtering ? 'mqtt.client.emptyMatchHint' : 'mqtt.client.emptyLiveHint')}</p>
                                {filtering
                                    ? <Button size="sm" onClick={resetFilters}>{t('mqtt.client.reset')}</Button>
                                    : !subs.length && !showAddSub && <Button icon={<Plus size={14} />} size="sm"
                                        onClick={() => setShowAddSub(true)}>{t('mqtt.client.addSubTitle')}</Button>}
                            </div>
                        )}
                        {filteredMessages.length > DISPLAY_LIMIT && (
                            <div className={m.limit}>{t('mqtt.client.showingLimit', {limit:DISPLAY_LIMIT, count:filteredMessages.length})}</div>
                        )}
                        {displayedMessages.map(msg => (
                            <MessageRow
                                key={msg.id}
                                msg={msg}
                                collapsed={defaultCollapsed !== toggledFoldIds.has(msg.id!)}
                                copied={copiedId === msg.id}
                                topicColor={topicColors.get(msg.topic)}
                                toggleMsgCollapse={toggleMsgCollapse}
                                copyPayload={copyPayload}
                                fillToPublish={fillToPublish}
                                setFilterTopic={setFilterTopic}
                            />
                        ))}
                    </div>
                    {!autoScroll && displayedMessages.length > 0 && (
                        <Button size="sm" className={m.jump} icon={<ArrowDown size={13} />} onClick={() => setAutoScroll(true)}>
                            {t('mqtt.client.latest')}
                        </Button>
                    )}
                </div>

                <section className={m.publishDock}>
                    <div className={m.publishBar}>
                        <button className={m.dockTitle} onClick={() => setPublishDockExpanded(!publishDockExpanded)}
                            title={t(publishDockExpanded ? 'mqtt.client.collapseEditor' : 'mqtt.client.expandEditor')}
                            aria-expanded={publishDockExpanded}>
                            {publishDockExpanded ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                            {t('mqtt.client.publish')}
                        </button>
                        <Input className={m.pubTopic} size="sm" value={pubTopic} onValueChange={setPubTopic}
                            placeholder={t('mqtt.client.pubTopicPlaceholder')} aria-label={t('mqtt.client.pubTopicPlaceholder')}
                            onPressEnter={doPublish} allowClear />
                        <Select size="sm" style={{width:88}} value={pubQos} onValueChange={setPubQos} options={qosOptions} />
                        <Checkbox checked={pubRetained} onCheckedChange={setPubRetained}>
                            {t('mqtt.client.retain')}
                        </Checkbox>
                        <Button variant="primary" size="sm" icon={<Send size={14} />} loading={busy === 'publish'}
                            disabled={!status.connected || !!busy || !pubTopic.trim()} onClick={doPublish}>
                            {t('mqtt.client.send')}
                        </Button>
                    </div>
                    {publishDockExpanded && (
                        <div className={m.publishEditorWrapper}>
                            <div className={m.editorControls}>
                                <span>{formatBytes(payloadSize)}</span>
                                <Button size="sm" variant="ghost" icon={<Sparkles size={13} />}
                                    title={t('mqtt.client.beautifyTitle')} onClick={beautifyJson}>
                                    {t('mqtt.client.beautify')}
                                </Button>
                                <Button size="sm" variant="ghost" icon={<Minimize2 size={13} />}
                                    title={t('mqtt.client.minifyTitle')} onClick={minifyJson}>
                                    {t('mqtt.client.minify')}
                                </Button>
                                <kbd>Ctrl / ⌘ + Enter</kbd>
                            </div>
                            <CodeEditor
                                value={pubPayload} onChange={setPubPayload}
                                lang={/^\s*[[{]/.test(pubPayload) ? 'json' : 'plain'}
                                bordered={false} lineNumbers={false}
                                placeholder={t('mqtt.client.editorPlaceholder')}
                                onModEnter={doPublish}
                            />
                        </div>
                    )}
                </section>
            </main>
        </div>
    )
}
