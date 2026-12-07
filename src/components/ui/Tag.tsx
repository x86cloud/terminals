import React from 'react'
import { X } from 'lucide-react'
import s from './Tag.module.less'

export type TagTone = 'default' | 'primary' | 'info' | 'blue' | 'success' | 'green' | 'warning' | 'orange' | 'gold' | 'danger' | 'red' | 'error' | 'purple' | 'cyan'

export interface TagProps extends React.HTMLAttributes<HTMLSpanElement> {
    tone?: TagTone
    icon?: React.ReactNode
    closable?: boolean
    onClose?: (e: React.MouseEvent) => void
}

function mapTone(tone: TagTone): string {
    switch (tone) {
        case 'primary':
        case 'info':
        case 'blue':
            return s.primary
        case 'success':
        case 'green':
            return s.success
        case 'warning':
        case 'orange':
        case 'gold':
            return s.warning
        case 'danger':
        case 'red':
        case 'error':
            return s.danger
        case 'purple':
            return s.purple
        case 'cyan':
            return s.cyan
        default:
            return ''
    }
}

export function Tag({ tone = 'default', icon, closable, onClose, className, children, ...rest }: TagProps) {
    return (
        <span className={`${s.tag} ${mapTone(tone)} ${className || ''}`} {...rest}>
            {icon}
            {children}
            {closable && (
                <button
                    type="button"
                    className={s.closeBtn}
                    onClick={(e) => {
                        e.stopPropagation()
                        onClose?.(e)
                    }}
                    aria-label="Remove"
                >
                    <X size={11} />
                </button>
            )}
        </span>
    )
}
