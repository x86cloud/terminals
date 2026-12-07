import React, { useEffect, useId } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import s from './Modal.module.less'

const modalStack: string[] = []

export interface ModalProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    title?: React.ReactNode
    headerExtra?: React.ReactNode
    footer?: React.ReactNode
    width?: number | string
    centered?: boolean
    closable?: boolean
    maskClosable?: boolean
    keyboard?: boolean
    destroyOnClose?: boolean
    className?: string
    styles?: {
        body?: React.CSSProperties
        content?: React.CSSProperties
    }
    children?: React.ReactNode
}

export function Modal({
    open,
    onOpenChange,
    title,
    headerExtra,
    footer,
    width = 480,
    centered = true,
    closable = true,
    maskClosable = true,
    keyboard = true,
    destroyOnClose = true,
    className,
    styles,
    children,
}: ModalProps) {
    const id = useId()

    useEffect(() => {
        if (!open) return
        modalStack.push(id)

        const onKeyDown = (e: KeyboardEvent) => {
            if (keyboard && e.key === 'Escape' && modalStack[modalStack.length - 1] === id) {
                e.stopPropagation()
                onOpenChange(false)
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
            const idx = modalStack.lastIndexOf(id)
            if (idx >= 0) modalStack.splice(idx, 1)
        }
    }, [open, id, keyboard, onOpenChange])

    if (!open && destroyOnClose) return null
    if (typeof document === 'undefined') return null

    const resolvedWidth = typeof width === 'number' ? `${width}px` : width

    return createPortal(
        <div
            className={`${s.backdrop} ${centered ? s.centered : ''}`}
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
                className={`${s.dialog} ${className || ''}`}
                style={{ width: resolvedWidth, ...styles?.content }}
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
                <div
                    className={s.body}
                    style={{
                        ...(styles?.body?.height ? { flex: '0 1 auto' } : {}),
                        ...styles?.body,
                    }}
                >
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
