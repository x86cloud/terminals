import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeFloatingPosition, type FloatingPlacement } from './floating'
import s from './Popover.module.less'

const PopoverNestingContext = createContext<((el: HTMLElement) => () => void) | null>(null)

export interface PopoverProps {
    open?: boolean
    onOpenChange?: (open: boolean) => void
    title?: React.ReactNode
    content: React.ReactNode
    placement?: FloatingPlacement
    trigger?: 'click' | 'hover'
    className?: string
    children: React.ReactNode
}

function PopoverPortal({
    triggerRef,
    title,
    content,
    placement,
    trigger,
    className,
    onClose,
    onHoverOpen,
}: {
    triggerRef: React.RefObject<HTMLSpanElement | null>
    title?: React.ReactNode
    content: React.ReactNode
    placement: FloatingPlacement
    trigger: 'click' | 'hover'
    className?: string
    onClose: () => void
    onHoverOpen: () => void
}) {
    const panelRef = useRef<HTMLDivElement | null>(null)
    const childPanelsRef = useRef<Set<HTMLElement>>(new Set())
    const registerWithParent = useContext(PopoverNestingContext)
    const [coords, setCoords] = useState({ top: -9999, left: -9999 })

    const registerChild = useCallback(
        (el: HTMLElement) => {
            childPanelsRef.current.add(el)
            const unregisterParent = registerWithParent?.(el)
            return () => {
                childPanelsRef.current.delete(el)
                unregisterParent?.()
            }
        },
        [registerWithParent]
    )

    useEffect(() => {
        const el = panelRef.current
        if (!el || !registerWithParent) return
        return registerWithParent(el)
    }, [registerWithParent])

    useLayoutEffect(() => {
        if (!triggerRef.current || !panelRef.current) return
        const pos = computeFloatingPosition(
            triggerRef.current.getBoundingClientRect(),
            panelRef.current.getBoundingClientRect(),
            placement,
            6,
        )
        setCoords({ top: pos.top, left: pos.left })
    }, [triggerRef, placement, content, title])

    useEffect(() => {
        const onDocDown = (e: MouseEvent) => {
            const target = e.target as Node
            const inChild = Array.from(childPanelsRef.current).some((el) => el.contains(target))
            if (triggerRef.current?.contains(target) || panelRef.current?.contains(target) || inChild) {
                return
            }
            onClose()
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose()
        }
        document.addEventListener('mousedown', onDocDown)
        window.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDocDown)
            window.removeEventListener('keydown', onKey)
        }
    }, [triggerRef, onClose])

    if (typeof document === 'undefined') return null

    return createPortal(
        <PopoverNestingContext.Provider value={registerChild}>
            <div
                ref={panelRef}
                className={`${s.popover} ${className || ''}`}
                style={{ top: coords.top, left: coords.left }}
                onMouseEnter={trigger === 'hover' ? onHoverOpen : undefined}
                onMouseLeave={trigger === 'hover' ? onClose : undefined}
            >
                {title && <div className={s.title}>{title}</div>}
                {content}
            </div>
        </PopoverNestingContext.Provider>,
        document.body,
    )
}

export function Popover({
    open: controlledOpen,
    onOpenChange,
    title,
    content,
    placement = 'bottom-start',
    trigger = 'click',
    className,
    children,
}: PopoverProps) {
    const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
    const isControlled = controlledOpen !== undefined
    const open = isControlled ? controlledOpen : uncontrolledOpen

    const setOpen = (next: boolean) => {
        if (!isControlled) setUncontrolledOpen(next)
        onOpenChange?.(next)
    }

    const triggerRef = useRef<HTMLSpanElement | null>(null)

    return (
        <>
            <span
                ref={triggerRef}
                className={s.trigger}
                onClick={trigger === 'click' ? () => setOpen(!open) : undefined}
                onMouseEnter={trigger === 'hover' ? () => setOpen(true) : undefined}
                onMouseLeave={trigger === 'hover' ? () => setOpen(false) : undefined}
            >
                {children}
            </span>
            {open && (
                <PopoverPortal
                    triggerRef={triggerRef}
                    title={title}
                    content={content}
                    placement={placement}
                    trigger={trigger}
                    className={className}
                    onClose={() => setOpen(false)}
                    onHoverOpen={() => setOpen(true)}
                />
            )}
        </>
    )
}
