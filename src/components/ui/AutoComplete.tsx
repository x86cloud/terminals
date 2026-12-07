import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeFloatingPosition } from './floating'
import { Input, type InputProps } from './Input'
import s from './Select.module.less'

export interface AutoCompleteOption {
    value: string
    label?: React.ReactNode
}

export interface AutoCompleteProps extends Omit<InputProps, 'onValueChange' | 'onSelect'> {
    options: Array<AutoCompleteOption | string>
    value?: string
    onValueChange?: (value: string) => void
    onSelect?: (value: string) => void
}

export function AutoComplete({
    options,
    value = '',
    onValueChange,
    onSelect,
    ...rest
}: AutoCompleteProps) {
    const [open, setOpen] = useState(false)
    const [coords, setCoords] = useState({ top: -9999, left: -9999, width: 160 })
    const wrapRef = useRef<HTMLDivElement | null>(null)
    const dropRef = useRef<HTMLDivElement | null>(null)

    const normalized = useMemo<AutoCompleteOption[]>(
        () => options.map((o) => (typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value })),
        [options],
    )

    const filtered = useMemo(() => {
        const q = value.trim().toLowerCase()
        if (!q) return normalized
        return normalized.filter((o) => o.value.toLowerCase().includes(q))
    }, [normalized, value])

    useLayoutEffect(() => {
        if (!open || !wrapRef.current || !dropRef.current) return
        const tr = wrapRef.current.getBoundingClientRect()
        const dr = dropRef.current.getBoundingClientRect()
        const pos = computeFloatingPosition(tr, dr, 'bottom-start', 4)
        setCoords({ top: pos.top, left: pos.left, width: tr.width })
    }, [open, filtered.length])

    useEffect(() => {
        if (!open) return
        const onDocDown = (e: MouseEvent) => {
            const target = e.target as Node
            if (wrapRef.current?.contains(target) || dropRef.current?.contains(target)) return
            setOpen(false)
        }
        document.addEventListener('mousedown', onDocDown)
        return () => document.removeEventListener('mousedown', onDocDown)
    }, [open])

    return (
        <div ref={wrapRef} style={{ width: '100%' }}>
            <Input
                value={value}
                onFocus={(e) => {
                    setOpen(true)
                    rest.onFocus?.(e)
                }}
                onValueChange={(v) => {
                    setOpen(true)
                    onValueChange?.(v)
                }}
                {...rest}
            />
            {open &&
                filtered.length > 0 &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        ref={dropRef}
                        className={s.dropdown}
                        style={{ top: coords.top, left: coords.left, minWidth: coords.width }}
                    >
                        <div className={s.list}>
                            {filtered.map((opt) => (
                                <button
                                    key={opt.value}
                                    type="button"
                                    className={`${s.option} ${opt.value === value ? s.selected : ''}`}
                                    onMouseDown={(e) => {
                                        e.preventDefault()
                                        onValueChange?.(opt.value)
                                        onSelect?.(opt.value)
                                        setOpen(false)
                                    }}
                                >
                                    <span>{opt.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>,
                    document.body,
                )}
        </div>
    )
}
