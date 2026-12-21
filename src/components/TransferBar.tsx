import { useState, useEffect, useRef } from 'react'
import { Button, Progress, toast } from '@/components/ui'
import { Upload, Download, X, ArrowDownUp, ChevronDown, ChevronUp, CircleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API, emitEvent, subscribe } from '@/api'
import { Transfer } from '@/types'
import { errorMessage, formatSize } from '@/utils'
import tb from '@/components/TransferBar.module.less'

interface Props {
    sessionId: string
}

export default function TransferBar({ sessionId }: Props) {
    const { t } = useTranslation('file')
    const [transfers, setTransfers] = useState<Transfer[]>([])
    const [open, setOpen] = useState(false)
    const prevRunningCount = useRef(0)

    useEffect(() => {
        let active = true
        let cleared = false
        const pendingMap = new Map<string, Transfer>()
        let rafId = 0

        const flushPending = () => {
            rafId = 0
            if (pendingMap.size === 0) return
            const batch = Array.from(pendingMap.values())
            pendingMap.clear()
            setTransfers((prev) => {
                const next = [...prev]
                for (const item of batch) {
                    const idx = next.findIndex((x) => x.id === item.id)
                    if (idx >= 0) {
                        next[idx] = item
                    } else {
                        next.push(item)
                    }
                }
                return next
            })
        }

        const offTransferUpdate = subscribe('transfer:update', (item: Transfer) => {
            if (!item || !item.id || item.sessionId !== sessionId) return
            pendingMap.set(item.id, item)
            if (!rafId) {
                rafId = requestAnimationFrame(flushPending)
            }
        })

        const offTransferCleared = subscribe('transfer:cleared', () => {
            cleared = true
            flushPending()
            setTransfers((prev) => prev.filter((item) => item.status === 'running'))
        })

        API.listTransfers()
            .then((list) => {
                if (!active) return
                const initial = list.filter(x => x.sessionId === sessionId && (!cleared || x.status === 'running'))
                setTransfers(prev => {
                    const existing = new Set(prev.map(item => item.id))
                    return [...prev, ...initial.filter(item => !existing.has(item.id))]
                })
            })
            .catch(() => undefined)

        return () => {
            active = false
            if (rafId) cancelAnimationFrame(rafId)
            pendingMap.clear()
            offTransferUpdate()
            offTransferCleared()
        }
    }, [sessionId])

    const running = transfers.filter((item) => item.status === 'running')

    const statusText: Record<string, string> = {
        running: t('transfers.running', { defaultValue: '传输中' }),
        done: t('transfers.done', { defaultValue: '已完成' }),
        error: t('transfers.error', { defaultValue: '失败' }),
        canceled: t('transfers.canceled', { defaultValue: '已取消' }),
    }

    // 当有新传输任务启动（进行中任务增加）时，自动展开面板
    useEffect(() => {
        if (running.length > prevRunningCount.current && running.length > 0) {
            setOpen(true)
        }
        prevRunningCount.current = running.length
    }, [running.length])

    if (transfers.length === 0) return null

    // 计算当前所有正在传输任务的总进度摘要
    const runningTotalSize = running.reduce((sum, item) => sum + (item.size > 0 ? item.size : 0), 0)
    const runningTransferred = running.reduce((sum, item) => sum + item.transferred, 0)
    const runningPercent =
        runningTotalSize > 0
            ? Math.min(100, Math.round((runningTransferred / runningTotalSize) * 100))
            : 0

    const handleCancel = (id: string) => {
        API.cancelTransfer(id).catch(err => toast.error(errorMessage(err)))
    }

    const handleClear = () => {
        API.clearFinishedTransfers()
            .then(() => {
                setTransfers((prev) => prev.filter((item) => item.status === 'running'))
                emitEvent('transfer:cleared')
            })
            .catch(err => toast.error(errorMessage(err)))
    }

    const failed = transfers.filter(item => item.status === 'error')
    const summary = running.length
        ? t('transfers.inProgress', { count: running.length })
        : failed.length
            ? t('transfers.failedCount', { count: failed.length })
            : t('transfers.totalCount', { count: transfers.length })
    const showPercent = running.length > 0 && running.every(item => item.size > 0)

    return (
        <div className={tb.capsuleWrapper} onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }}>
            <button type="button" className={tb.capsuleBtn} aria-expanded={open}
                data-failed={!!failed.length && !running.length}
                onClick={() => setOpen(v => !v)} title={t('transfers.title')}>
                {failed.length && !running.length ? <CircleAlert size={14} /> : <ArrowDownUp size={14} />}
                {summary}
                {showPercent && <span>{runningPercent}%</span>}
                {open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>

            {open && (
                <div className={tb.transferDrawer}>
                    <div className={tb.drawerHead}>
                        <strong>{t('transfers.title')}</strong>
                        <span>{transfers.length}</span>
                        <Button size="sm" variant="ghost" disabled={running.length === transfers.length}
                            title={t('transfers.clearAll')} onClick={handleClear}>{t('transfers.clear')}</Button>
                        <Button size="sm" variant="ghost" title={t('transfers.close')} aria-label={t('transfers.close')}
                            icon={<ChevronDown size={16} />} onClick={() => setOpen(false)} />
                    </div>

                    <div className={tb.transferList}>
                        {[...running, ...failed, ...transfers.filter(item => item.status === 'done' || item.status === 'canceled')].map(item => {
                            const upload = item.kind === 'upload'
                            const percent = item.size > 0 ? Math.min(100, Math.round(item.transferred / item.size * 100)) : null
                            return (
                                <div key={item.id} className={tb.transferItem} data-status={item.status}>
                                    <span className={tb.kind} data-upload={upload}
                                        title={t(upload ? 'transfers.upload' : 'transfers.download')}>
                                        {upload ? <Upload size={15} /> : <Download size={15} />}
                                    </span>
                                    <div className={tb.details}>
                                        <div className={tb.titleLine}>
                                            <span className={tb.name} title={upload ? item.remotePath : item.localPath}>{item.name}</span>
                                            <span className={tb.status}>{statusText[item.status]}</span>
                                        </div>
                                        {item.status === 'running' && percent !== null && (
                                            <Progress percent={percent} size="sm" showInfo={false} />
                                        )}
                                        <div className={tb.subtitle}>
                                            {item.error ? (
                                                <span className={tb.error} title={item.error}>{item.error}</span>
                                            ) : (
                                                <span>
                                                    {formatSize(item.transferred)}
                                                    {item.status !== 'done' && item.size > 0 && ' / ' + formatSize(item.size)}
                                                </span>
                                            )}
                                            {item.status === 'running' && percent !== null && <span>{percent}%</span>}
                                        </div>
                                    </div>
                                    {item.status === 'running' && (
                                        <Button size="sm" variant="danger-ghost" title={t('transfers.cancelTip')}
                                            aria-label={t('transfers.cancelTip')} icon={<X size={15} />} onClick={() => handleCancel(item.id)} />
                                    )}
                                </div>
                            )
                        })}
                    </div>
                </div>
            )}
        </div>
    )
}
