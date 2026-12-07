import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeFloatingPosition, type FloatingPlacement } from './floating'
import s from './Tooltip.module.less'

export interface TooltipProps {
    content?: React.ReactNode
    placement?: FloatingPlacement
    delay?: number
    disabled?: boolean
    children: React.ReactNode
}

function TooltipPopup({
    triggerRef,
    content,
    placement,
}: {
    triggerRef: React.RefObject<HTMLSpanElement | null>
    content: React.ReactNode
    placement: FloatingPlacement
}) {
    const tipRef = useRef<HTMLDivElement | null>(null)
    const [coords, setCoords] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 })

    useLayoutEffect(() => {
        if (!triggerRef.current || !tipRef.current) return
        const pos = computeFloatingPosition(
            triggerRef.current.getBoundingClientRect(),
            tipRef.current.getBoundingClientRect(),
            placement,
            6,
        )
        setCoords({ top: pos.top, left: pos.left })
    }, [triggerRef, placement, content])

    if (typeof document === 'undefined') return null

    return createPortal(
        <div
            ref={tipRef}
            role="tooltip"
            className={s.tip}
            style={{ top: coords.top, left: coords.left }}
        >
            {content}
        </div>,
        document.body,
    )
}

export function Tooltip({
    content,
    placement = 'top',
    delay = 220,
    disabled = false,
    children,
}: TooltipProps) {
    const [open, setOpen] = useState(false)
    const triggerRef = useRef<HTMLSpanElement | null>(null)
    const timerRef = useRef<number | null>(null)

    const clearTimer = () => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current)
            timerRef.current = null
        }
    }

    useEffect(() => clearTimer, [])

    if (!content || disabled) {
        return <>{children}</>
    }

    const show = () => {
        clearTimer()
        timerRef.current = window.setTimeout(() => setOpen(true), delay)
    }

    const hide = () => {
        clearTimer()
        setOpen(false)
    }

    return (
        <>
            <span
                ref={triggerRef}
                className={s.trigger}
                onMouseEnter={show}
                onMouseLeave={hide}
                onFocus={show}
                onBlur={hide}
            >
                {children}
            </span>
            {open && <TooltipPopup triggerRef={triggerRef} content={content} placement={placement} />}
        </>
    )
}
