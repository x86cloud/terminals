import { ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { RefreshCw, WifiOff, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { emit } from '@tauri-apps/api/event'
import { API, subscribe } from '@/api'
import { useSession } from '@/contexts/SessionContext'
import { ConnDisconnectedEvent, ConnReconnectedEvent, ReconnectUiState } from '@/types'
import { errorMessage } from '@/utils'
import s from '@/pages/ssh/DisconnectOverlay.module.less'

export type GuardedConnKind = 'mysql' | 'postgres' | 'redis' | 'mongo' | 'docker' | 'mqtt'

const MAX_AUTO_RECONNECT = 3
const AUTO_RECONNECT_DELAYS = [1000, 2000, 4000]

export interface ConnectionGuardProps {
    kind: GuardedConnKind
    id: string
    target: string
    enabled?: boolean
    onClose: () => void
    children: ReactNode
}

async function reconnectProtocol(kind: GuardedConnKind, id: string): Promise<boolean> {
    switch (kind) {
        case 'mysql':
            return API.mysqlConnectEx(id)
        case 'postgres':
            return API.postgresConnect(id)
        case 'redis':
            return API.redisConnect(id)
        case 'mongo':
            return API.mongoConnect(id)
        case 'docker':
            return API.dockerConnect(id)
        case 'mqtt':
            return API.mqttConnect(id)
    }
}

export default function ConnectionGuard({
    kind,
    id,
    target,
    enabled = true,
    onClose,
    children,
}: ConnectionGuardProps) {
    const { t } = useTranslation('common')
    const { updateSession } = useSession()

    const [status, setStatus] = useState<ReconnectUiState>('connected')
    const statusRef = useRef<ReconnectUiState>('connected')
    statusRef.current = status

    const [reason, setReason] = useState('')
    const [lastError, setLastError] = useState('')
    const [autoAttempt, setAutoAttempt] = useState(0)
    const [attemptInFlight, setAttemptInFlight] = useState(false)

    const timerRef = useRef<number | null>(null)
    const mountedRef = useRef(true)
    const reconnectRunIdRef = useRef(0)

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current)
            timerRef.current = null
        }
    }, [])

    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            clearTimer()
        }
    }, [clearTimer])

    const markConnected = useCallback(() => {
        clearTimer()
        reconnectRunIdRef.current += 1
        setStatus('connected')
        setReason('')
        setLastError('')
        setAutoAttempt(0)
        setAttemptInFlight(false)
        updateSession(kind, id, { connected: true, reconnectState: 'connected' })
    }, [clearTimer, id, kind, updateSession])

    const runReconnectOnce = useCallback(async (): Promise<boolean> => {
        if (!mountedRef.current) return false
        setAttemptInFlight(true)
        try {
            const ok = await reconnectProtocol(kind, id)
            if (!mountedRef.current) return false
            if (ok) {
                markConnected()
                if (kind !== 'mqtt') {
                    void emit('conn:reconnected', { kind, id }).catch(() => {})
                }
                return true
            }
            setLastError(t('disconnectOverlay.reconnectFailed'))
            return false
        } catch (err) {
            if (!mountedRef.current) return false
            setLastError(errorMessage(err))
            return false
        } finally {
            if (mountedRef.current) {
                setAttemptInFlight(false)
            }
        }
    }, [id, kind, markConnected, t])

    const startAutoReconnect = useCallback(
        (dcReason: string) => {
            clearTimer()
            const runId = ++reconnectRunIdRef.current
            setStatus('reconnecting')
            setReason(dcReason)
            setLastError('')
            setAutoAttempt(1)
            updateSession(kind, id, { connected: false, reconnectState: 'reconnecting' })

            const step = (attemptIdx: number) => {
                if (!mountedRef.current || reconnectRunIdRef.current !== runId) return
                const delay = AUTO_RECONNECT_DELAYS[attemptIdx] ?? AUTO_RECONNECT_DELAYS[AUTO_RECONNECT_DELAYS.length - 1]
                timerRef.current = window.setTimeout(async () => {
                    if (!mountedRef.current || reconnectRunIdRef.current !== runId) return
                    setAutoAttempt(attemptIdx + 1)
                    const ok = await runReconnectOnce()
                    if (!mountedRef.current || reconnectRunIdRef.current !== runId || ok) return

                    if (attemptIdx + 1 < MAX_AUTO_RECONNECT) {
                        step(attemptIdx + 1)
                    } else {
                        setStatus('disconnected')
                        updateSession(kind, id, { connected: false, reconnectState: 'disconnected' })
                    }
                }, delay)
            }

            step(0)
        },
        [clearTimer, id, kind, runReconnectOnce, updateSession],
    )

    useEffect(() => {
        if (!enabled) {
            if (statusRef.current !== 'connected') {
                markConnected()
            }
            return
        }

        const offDisconnected = subscribe('conn:disconnected', (ev: ConnDisconnectedEvent) => {
            if (!ev || ev.kind !== kind || ev.id !== id) return
            if (ev.autoReconnecting) {
                // Backend (e.g. MQTT EventLoop) manages its own reconnect loop
                clearTimer()
                reconnectRunIdRef.current += 1
                setStatus('reconnecting')
                setReason(ev.reason || '')
                setLastError('')
                setAutoAttempt(0)
                setAttemptInFlight(true)
                updateSession(kind, id, { connected: false, reconnectState: 'reconnecting' })
                return
            }
            if (statusRef.current === 'reconnecting') return
            startAutoReconnect(ev.reason || '')
        })

        const offReconnected = subscribe('conn:reconnected', (ev: ConnReconnectedEvent) => {
            if (!ev || ev.kind !== kind || ev.id !== id) return
            markConnected()
        })

        return () => {
            offDisconnected()
            offReconnected()
        }
    }, [clearTimer, enabled, id, kind, markConnected, startAutoReconnect, updateSession])

    const handleManualReconnect = useCallback(async () => {
        clearTimer()
        reconnectRunIdRef.current += 1
        setStatus('reconnecting')
        setLastError('')
        setAutoAttempt(0)
        updateSession(kind, id, { connected: false, reconnectState: 'reconnecting' })
        const ok = await runReconnectOnce()
        if (!ok && mountedRef.current) {
            setStatus('disconnected')
            updateSession(kind, id, { connected: false, reconnectState: 'disconnected' })
        }
    }, [clearTimer, id, kind, runReconnectOnce, updateSession])

    const handleClose = useCallback(() => {
        clearTimer()
        reconnectRunIdRef.current += 1
        onClose()
    }, [clearTimer, onClose])

    const isReconnecting = status === 'reconnecting'
    const showOverlay = enabled && status !== 'connected'

    return (
        <div
            style={{
                position: 'relative',
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                minWidth: 0,
            }}
        >
            {children}
            {showOverlay && (
                <div className={s.overlay} role="dialog" aria-modal="false">
                    <div className={s.card}>
                        <div className={`${s.iconBadge} ${isReconnecting ? s.reconnecting : s.danger}`}>
                            {isReconnecting ? <RefreshCw size={20} className={s.spinning} /> : <WifiOff size={20} />}
                        </div>

                        <h3 className={s.title}>
                            {isReconnecting
                                ? t('disconnectOverlay.reconnectingTitle')
                                : t('disconnectOverlay.disconnectedTitle')}
                        </h3>

                        <p className={s.subtitle}>
                            <span className={s.hostText}>{target}</span>
                            {reason && (
                                <>
                                    <span className={s.sep}>·</span>
                                    <span>{t('disconnectOverlay.reason', { reason })}</span>
                                </>
                            )}
                        </p>

                        {isReconnecting ? (
                            autoAttempt > 0 && (
                                <p className={s.subtitle}>
                                    {t('disconnectOverlay.attemptProgress', {
                                        attempt: autoAttempt,
                                        max: MAX_AUTO_RECONNECT,
                                    })}
                                </p>
                            )
                        ) : (
                            <p className={`${s.subtitle} ${s.errorSubtitle}`}>
                                {lastError || t('disconnectOverlay.reconnectFailed')}
                            </p>
                        )}

                        <div className={s.actions}>
                            <Button
                                variant="primary"
                                icon={<RefreshCw size={14} className={attemptInFlight ? s.spinning : undefined} />}
                                loading={attemptInFlight}
                                disabled={attemptInFlight}
                                onClick={() => void handleManualReconnect()}
                            >
                                {attemptInFlight
                                    ? t('disconnectOverlay.reconnectingBtn')
                                    : t('disconnectOverlay.reconnectBtn')}
                            </Button>
                            <Button icon={<X size={14} />} onClick={handleClose}>
                                {t('disconnectOverlay.closeBtn')}
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
