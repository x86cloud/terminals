import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Segmented } from '@/components/ui'
import { Activity, BarChart2, Clock, Play, Plug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import DashboardPanel from '@/pages/ssh/dashboard/DashboardPanel'
import ProcessPanel from '@/pages/ssh/process/ProcessPanel'
import ServicePanel from '@/pages/ssh/service/ServicePanel'
import CronPanel from '@/pages/ssh/cron/CronPanel'
import { appStorage } from '@/utils/storage'
import f from './OpsFloatingMenu.module.less'

export type OpsTabKey = 'dashboard' | 'process' | 'service' | 'cron'

interface FabPos {
    right: number
    bottom: number
}

const FAB_STORAGE_KEY = 'ssh_ops_fab_pos'
const DEFAULT_FAB_POS: FabPos = { right: 24, bottom: 24 }

interface Props {
    sessionId: string
    sessionTitle: string
    active: boolean
    reconnectSeq: number
    showFilePanel: boolean
    filePanelWidth: number
    workspaceRef: React.RefObject<HTMLDivElement | null>
}

export default function OpsFloatingMenu({
    sessionId,
    sessionTitle,
    active,
    reconnectSeq,
    showFilePanel,
    filePanelWidth,
    workspaceRef,
}: Props) {
    const { t } = useTranslation('ssh')
    const [menuOpen, setMenuOpen] = useState(false)
    const [modalOpen, setModalOpen] = useState(false)
    const [activeTab, setActiveTab] = useState<OpsTabKey>('dashboard')
    const [dragging, setDragging] = useState(false)
    const [pos, setPos] = useState<FabPos>(() => {
        const saved = appStorage.get<FabPos>(FAB_STORAGE_KEY, DEFAULT_FAB_POS)
        return {
            right: typeof saved?.right === 'number' && saved.right >= 12 ? saved.right : 24,
            bottom: typeof saved?.bottom === 'number' && saved.bottom >= 12 ? saved.bottom : 24,
        }
    })

    const closeTimerRef = useRef<number | null>(null)
    const draggingRef = useRef(false)
    const posRef = useRef(pos)
    posRef.current = pos

    useEffect(() => {
        return () => {
            if (closeTimerRef.current !== null) {
                window.clearTimeout(closeTimerRef.current)
            }
        }
    }, [])

    const effectiveRight = showFilePanel
        ? Math.max(pos.right, filePanelWidth + 20)
        : pos.right

    const handleMouseEnter = () => {
        if (draggingRef.current) return
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current)
            closeTimerRef.current = null
        }
        setMenuOpen(true)
    }

    const handleMouseLeave = () => {
        if (closeTimerRef.current !== null) {
            window.clearTimeout(closeTimerRef.current)
        }
        closeTimerRef.current = window.setTimeout(() => {
            setMenuOpen(false)
            closeTimerRef.current = null
        }, 260)
    }

    const openTool = useCallback((tab: OpsTabKey) => {
        setActiveTab(tab)
        setMenuOpen(false)
        setModalOpen(true)
    }, [])

    const onBallMouseDown = (e: React.MouseEvent<HTMLButtonElement>) => {
        if (e.button !== 0) return
        e.preventDefault()
        const startX = e.clientX
        const startY = e.clientY
        const startRight = effectiveRight
        const startBottom = posRef.current.bottom
        let moved = false

        const onMouseMove = (ev: MouseEvent) => {
            const dx = ev.clientX - startX
            const dy = ev.clientY - startY
            if (!moved && Math.hypot(dx, dy) > 5) {
                moved = true
                draggingRef.current = true
                setDragging(true)
                setMenuOpen(false)
            }
            if (!moved) return
            const rect = workspaceRef.current?.getBoundingClientRect()
            const maxR = Math.max(24, (rect?.width ?? 1000) - 64)
            const maxB = Math.max(24, (rect?.height ?? 600) - 64)
            const nextRight = Math.min(maxR, Math.max(12, Math.round(startRight - dx)))
            const nextBottom = Math.min(maxB, Math.max(12, Math.round(startBottom - dy)))
            setPos({ right: nextRight, bottom: nextBottom })
        }

        const onMouseUp = () => {
            window.removeEventListener('mousemove', onMouseMove)
            window.removeEventListener('mouseup', onMouseUp)
            if (moved) {
                draggingRef.current = false
                setDragging(false)
                appStorage.set(FAB_STORAGE_KEY, posRef.current)
            } else {
                setMenuOpen(false)
                setModalOpen(true)
            }
        }

        window.addEventListener('mousemove', onMouseMove)
        window.addEventListener('mouseup', onMouseUp)
    }

    const wsRect = workspaceRef.current?.getBoundingClientRect()
    const wsWidth = wsRect?.width ?? 1000
    const wsHeight = wsRect?.height ?? 600
    const openLeft = effectiveRight < wsWidth / 2
    const openUp = pos.bottom < wsHeight / 2

    const fanAngles = openLeft
        ? openUp
            ? [-82, -116, -150, -184]
            : [82, 116, 150, 184]
        : openUp
          ? [-98, -64, -30, 4]
          : [98, 64, 30, -4]

    const fanRadius = 104
    const fanItems: Array<{ key: OpsTabKey; label: string; icon: React.ReactNode }> = [
        { key: 'dashboard', label: t('tabs.dashboard'), icon: <BarChart2 size={15} /> },
        { key: 'process', label: t('tabs.process'), icon: <Play size={15} /> },
        { key: 'service', label: t('tabs.service'), icon: <Plug size={15} /> },
        { key: 'cron', label: t('tabs.cron'), icon: <Clock size={15} /> },
    ]

    return (
        <>
            <div
                className={`${f.fabWrap} ${dragging ? f.dragging : ''}`}
                style={{ right: effectiveRight, bottom: pos.bottom }}
                onMouseEnter={handleMouseEnter}
                onMouseLeave={handleMouseLeave}
            >
                {fanItems.map((item, idx) => {
                    const rad = (fanAngles[idx] * Math.PI) / 180
                    const dx = Math.round(Math.cos(rad) * fanRadius)
                    const dy = Math.round(Math.sin(rad) * fanRadius)
                    return (
                        <div
                            key={item.key}
                            className={`${f.fanSlot} ${menuOpen ? f.open : ''}`}
                            style={{
                                transform: menuOpen
                                    ? `translate(${dx}px, ${dy}px) scale(1)`
                                    : 'translate(0px, 0px) scale(0.45)',
                                transitionDelay: menuOpen ? `${idx * 28}ms` : '0ms',
                            }}
                        >
                            <button
                                type="button"
                                className={f.bubbleBtn}
                                aria-label={item.label}
                                onClick={() => openTool(item.key)}
                            >
                                {item.icon}
                            </button>
                        </div>
                    )
                })}

                <button
                    type="button"
                    className={f.mainBall}
                    aria-label={t(`tabs.${activeTab}`)}
                    onMouseDown={onBallMouseDown}
                >
                    <Activity size={18} />
                </button>
            </div>

            <Modal
                open={modalOpen}
                onOpenChange={(v) => { if (!v) setModalOpen(false) }}
                footer={null}
                centered
                width="min(1080px, 88vw)"
                destroyOnClose
                title={
                    <div className={f.modalHeader}>
                        <div className={f.modalTitle}>
                            <Activity size={16} color="var(--accent)" />
                            <span>{t(`tabs.${activeTab}`)}</span>
                            <span className={f.modalHost}>({sessionTitle})</span>
                        </div>
                        <Segmented
                            size="sm"
                            value={activeTab}
                            onValueChange={(val) => setActiveTab(val as OpsTabKey)}
                            options={[
                                {
                                    label: <span className={f.tabLabel}><BarChart2 size={13} /> {t('tabs.dashboard')}</span>,
                                    value: 'dashboard',
                                },
                                {
                                    label: <span className={f.tabLabel}><Play size={13} /> {t('tabs.process')}</span>,
                                    value: 'process',
                                },
                                {
                                    label: <span className={f.tabLabel}><Plug size={13} /> {t('tabs.service')}</span>,
                                    value: 'service',
                                },
                                {
                                    label: <span className={f.tabLabel}><Clock size={13} /> {t('tabs.cron')}</span>,
                                    value: 'cron',
                                },
                            ]}
                        />
                    </div>
                }
                styles={{
                    body: {
                        height: '72vh',
                        padding: 0,
                        overflow: 'hidden',
                    },
                }}
            >
                <div className={f.modalBody}>
                    {activeTab === 'dashboard' && (
                        <DashboardPanel
                            sessionId={sessionId}
                            active={active && modalOpen}
                            reconnectSeq={reconnectSeq}
                        />
                    )}
                    {activeTab === 'process' && (
                        <ProcessPanel
                            sessionId={sessionId}
                            active={active && modalOpen}
                            reconnectSeq={reconnectSeq}
                        />
                    )}
                    {activeTab === 'service' && (
                        <ServicePanel
                            sessionId={sessionId}
                            active={active && modalOpen}
                            reconnectSeq={reconnectSeq}
                        />
                    )}
                    {activeTab === 'cron' && (
                        <CronPanel
                            sessionId={sessionId}
                            active={active && modalOpen}
                            reconnectSeq={reconnectSeq}
                        />
                    )}
                </div>
            </Modal>
        </>
    )
}
