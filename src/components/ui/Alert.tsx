import React from 'react'
import { Info, CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react'
import s from './Alert.module.less'

export type AlertVariant = 'info' | 'success' | 'warning' | 'error'

export interface AlertProps {
    variant?: AlertVariant
    title?: React.ReactNode
    description?: React.ReactNode
    action?: React.ReactNode
    closable?: boolean
    onClose?: () => void
    className?: string
    style?: React.CSSProperties
}

const iconMap: Record<AlertVariant, React.ReactNode> = {
    info: <Info size={15} />,
    success: <CheckCircle2 size={15} />,
    warning: <AlertTriangle size={15} />,
    error: <XCircle size={15} />,
}

export function Alert({
    variant = 'info',
    title,
    description,
    action,
    closable = false,
    onClose,
    className,
    style,
}: AlertProps) {
    return (
        <div role="alert" className={`${s.alert} ${s[variant]} ${className || ''}`} style={style}>
            <span className={s.icon}>{iconMap[variant]}</span>
            <div className={s.content}>
                {title && <div className={s.title}>{title}</div>}
                {description && <div className={s.description}>{description}</div>}
            </div>
            {action}
            {closable && (
                <button type="button" className={s.closeBtn} onClick={onClose} aria-label="Close">
                    <X size={13} />
                </button>
            )}
        </div>
    )
}
