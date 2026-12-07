import React, { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import s from './Drawer.module.less'

export interface DrawerProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    title?: React.ReactNode
    headerExtra?: React.ReactNode
    footer?: React.ReactNode
    placement?: 'right' | 'left'
    size?: number | string
    closable?: boolean
    maskClosable?: boolean
    destroyOnClose?: boolean
    className?: string
    styles?: {
        body?: React.CSSProperties
    }
    children?: React.ReactNode
}

export function Drawer({
    open,
    onOpenChange,
    title,
    headerExtra,
    footer,
    placement = 'right',
    size = 520,
    closable = true,
    maskClosable = true,
    destroyOnClose = true,
    className,
    styles,
    children,
}: DrawerProps) {
    useEffect(() => {
        if (!open) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation()
                onOpenChange(false)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [open, onOpenChange])

    if (!open && destroyOnClose) return null
    if (typeof document === 'undefined') return null

    const width = typeof size === 'number' ? `${size}px` : size

    return createPortal(
        <div
            className={`${s.backdrop} ${s[placement]}`}
            style={{ display: open ? undefined : 'none' }}
            onMouseDown={(e) => {
                if (maskClosable && e.target === e.currentTarget) {
                    onOpenChange(false)
                }
            }}
        >
            <div
                role="dialog"
                aria-modal="true"
                className={`${s.panel} ${className || ''}`}
                style={{ width }}
            >
                {(title !== undefined || closable || headerExtra) && (
                    <div className={s.header}>
                        <div className={s.title}>{title}</div>
                        <div className={s.headerRight}>
                            {headerExtra}
                            {closable && (
                                <button
                                    type="button"
                                    className={s.closeBtn}
                                    onClick={() => onOpenChange(false)}
                                    aria-label="Close"
                                >
                                    <X size={15} />
                                </button>
                            )}
                        </div>
                    </div>
                )}
                <div className={s.body} style={styles?.body}>
                    {children}
                </div>
                {footer !== undefined && footer !== null && (
                    <div className={s.footer}>{footer}</div>
                )}
            </div>
        </div>,
        document.body,
    )
}
