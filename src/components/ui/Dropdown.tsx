import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeFloatingPosition, type FloatingPlacement } from './floating'
import s from './Dropdown.module.less'

export interface DropdownItem {
    key: string
    label?: React.ReactNode
    icon?: React.ReactNode
    danger?: boolean
    disabled?: boolean
    divider?: boolean
    onClick?: () => void
}

export interface DropdownProps {
    items: DropdownItem[]
    placement?: FloatingPlacement
    trigger?: 'click' | 'contextMenu'
    disabled?: boolean
    triggerClassName?: string
    onSelect?: (key: string) => void
    children: React.ReactNode
}

function DropdownMenuPortal({
    triggerRef,
    anchorPoint,
    items,
    placement,
    onSelect,
    onClose,
}: {
    triggerRef: React.RefObject<HTMLSpanElement | null>
    anchorPoint?: { x: number; y: number } | null
    items: DropdownItem[]
    placement: FloatingPlacement
    onSelect?: (key: string) => void
    onClose: () => void
}) {
    const menuRef = useRef<HTMLDivElement | null>(null)
    const [coords, setCoords] = useState({ top: -9999, left: -9999 })

    useLayoutEffect(() => {
        if (!menuRef.current) return
        const anchorRect = anchorPoint
            ? new DOMRect(anchorPoint.x, anchorPoint.y, 0, 0)
            : triggerRef.current?.getBoundingClientRect()
        if (!anchorRect) return
        const pos = computeFloatingPosition(
            anchorRect,
            menuRef.current.getBoundingClientRect(),
            placement,
            anchorPoint ? 2 : 4,
        )
        setCoords({ top: pos.top, left: pos.left })
    }, [triggerRef, anchorPoint, placement, items])

    useEffect(() => {
        const onDocDown = (e: MouseEvent) => {
            const target = e.target as Node
            if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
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
        <div
            ref={menuRef}
            role="menu"
            className={s.menu}
            style={{ top: coords.top, left: coords.left }}
        >
            {items.map((item) =>
                item.divider ? (
                    <div key={item.key} className={s.divider} />
                ) : (
                    <button
                        key={item.key}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        className={`${s.item} ${item.danger ? s.danger : ''}`}
                        onClick={() => {
                            onClose()
                            item.onClick?.()
                            onSelect?.(item.key)
                        }}
                    >
                        {item.icon && <span className={s.itemIcon}>{item.icon}</span>}
                        <span>{item.label}</span>
                    </button>
                ),
            )}
        </div>,
        document.body,
    )
}

export function Dropdown({
    items,
    placement = 'bottom-start',
    trigger = 'click',
    disabled = false,
    triggerClassName,
    onSelect,
    children,
}: DropdownProps) {
    const [open, setOpen] = useState(false)
    const [anchorPoint, setAnchorPoint] = useState<{ x: number; y: number } | null>(null)
    const triggerRef = useRef<HTMLSpanElement | null>(null)

    if (disabled) return <>{children}</>

    return (
        <>
            <span
                ref={triggerRef}
                className={triggerClassName ? `${s.trigger} ${triggerClassName}` : s.trigger}
                onClick={
                    trigger === 'click'
                        ? (e) => {
                              e.stopPropagation()
                              setAnchorPoint(null)
                              setOpen((v) => !v)
                          }
                        : undefined
                }
                onContextMenu={
                    trigger === 'contextMenu'
                        ? (e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              setAnchorPoint({ x: e.clientX, y: e.clientY })
                              setOpen(true)
                          }
                        : undefined
                }
            >
                {children}
            </span>
            {open && (
                <DropdownMenuPortal
                    triggerRef={triggerRef}
                    anchorPoint={trigger === 'contextMenu' ? anchorPoint : null}
                    items={items}
                    placement={placement}
                    onSelect={onSelect}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    )
}
