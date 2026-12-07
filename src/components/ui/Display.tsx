import React from 'react'
import { Loader2, Inbox, CheckCircle2, XCircle, AlertTriangle, Info } from 'lucide-react'
import s from './Display.module.less'

export function Spin({
    spinning = true,
    size = 'md',
    tip,
    className,
    children,
}: {
    spinning?: boolean
    size?: 'sm' | 'md' | 'lg'
    tip?: React.ReactNode
    className?: string
    children?: React.ReactNode
}) {
    const px = size === 'sm' ? 14 : size === 'lg' ? 24 : 18
    if (!children) {
        return (
            <span className={`${s.inline} ${className || ''}`}>
                <Loader2 size={px} className={s.spinner} />
                {tip && <span className={s.tip}>{tip}</span>}
            </span>
        )
    }
    return (
        <div className={`${s.spinWrap} ${className || ''}`}>
            {children}
            {spinning && (
                <div className={s.overlay}>
                    <Loader2 size={px} className={s.spinner} />
                    {tip && <span className={s.tip}>{tip}</span>}
                </div>
            )}
        </div>
    )
}

export function Progress({
    percent = 0,
    status = 'normal',
    showInfo = true,
    size = 'md',
    strokeColor,
}: {
    percent?: number
    status?: 'normal' | 'success' | 'exception'
    showInfo?: boolean
    size?: 'sm' | 'md'
    strokeColor?: string
}) {
    const clamped = Math.max(0, Math.min(100, percent))
    return (
        <div className={s.progressWrap}>
            <div className={`${s.progressTrack} ${size === 'sm' ? s.sm : ''}`}>
                <div
                    className={`${s.progressFill} ${status !== 'normal' ? s[status] : ''}`}
                    style={{ width: `${clamped}%`, background: strokeColor }}
                />
            </div>
            {showInfo && <span className={s.progressText}>{Math.round(clamped)}%</span>}
        </div>
    )
}

export function Divider({ style, className }: { style?: React.CSSProperties; className?: string }) {
    return <div className={`${s.divider} ${className || ''}`} style={style} />
}

export function Card({
    title,
    extra,
    children,
    className,
    style,
    bodyStyle,
}: {
    title?: React.ReactNode
    extra?: React.ReactNode
    children?: React.ReactNode
    className?: string
    style?: React.CSSProperties
    bodyStyle?: React.CSSProperties
}) {
    return (
        <div className={`${s.card} ${className || ''}`} style={style}>
            {(title || extra) && (
                <div className={s.cardHeader}>
                    <span>{title}</span>
                    {extra}
                </div>
            )}
            <div className={s.cardBody} style={bodyStyle}>
                {children}
            </div>
        </div>
    )
}

export function Empty({ description = '暂无数据', icon }: { description?: React.ReactNode; icon?: React.ReactNode }) {
    return (
        <div className={s.empty}>
            {icon || <Inbox size={26} strokeWidth={1.4} style={{ opacity: 0.55 }} />}
            <div>{description}</div>
        </div>
    )
}

export function Result({
    status = 'info',
    title,
    subTitle,
    extra,
}: {
    status?: 'success' | 'error' | 'warning' | 'info'
    title?: React.ReactNode
    subTitle?: React.ReactNode
    extra?: React.ReactNode
}) {
    const colorMap = {
        success: 'var(--ok)',
        error: 'var(--danger)',
        warning: 'var(--warn)',
        info: 'var(--accent)',
    }
    const Icon =
        status === 'success'
            ? CheckCircle2
            : status === 'error'
              ? XCircle
              : status === 'warning'
                ? AlertTriangle
                : Info
    return (
        <div className={s.result}>
            <Icon size={36} style={{ color: colorMap[status] }} />
            {title && <div className={s.resultTitle}>{title}</div>}
            {subTitle && <div className={s.resultSub}>{subTitle}</div>}
            {extra && <div style={{ marginTop: 6 }}>{extra}</div>}
        </div>
    )
}
