import React from 'react'
import s from './Badge.module.less'

export interface BadgeProps {
    status?: 'success' | 'error' | 'warning' | 'processing' | 'default'
    text?: React.ReactNode
    count?: number | string
    children?: React.ReactNode
}

export function Badge({ status, text, count, children }: BadgeProps) {
    if (status) {
        return (
            <span className={s.statusWrap}>
                <span className={`${s.dot} ${status !== 'default' ? s[status] : ''}`} />
                {text !== undefined && <span>{text}</span>}
            </span>
        )
    }

    if (children) {
        return (
            <span className={s.countWrap}>
                {children}
                {count !== undefined && count !== 0 && <span className={s.countBadge}>{count}</span>}
            </span>
        )
    }

    return count !== undefined ? <span className={s.countBadge}>{count}</span> : null
}
