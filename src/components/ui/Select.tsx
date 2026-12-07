import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, X } from 'lucide-react'
import { computeFloatingPosition } from './floating'
import { Input } from './Input'
import s from './Select.module.less'

export interface SelectOption<T extends string | number = string | number> {
    label: React.ReactNode
    value: T
    disabled?: boolean
}

export interface SelectOptionGroup<T extends string | number = string | number> {
    label: React.ReactNode
    options: Array<SelectOption<T>>
}

export type SelectOptionOrGroup<T extends string | number = string | number> =
    | SelectOption<T>
    | SelectOptionGroup<T>

function isGroup<T extends string | number>(item: SelectOptionOrGroup<T>): item is SelectOptionGroup<T> {
    return 'options' in item && Array.isArray(item.options)
}

export interface SelectProps<T extends string | number = string | number> {
    value?: T | T[] | null
    onValueChange?: (value: any) => void
    options: Array<SelectOptionOrGroup<T>>
    multiple?: boolean
    searchable?: boolean
    allowClear?: boolean
    placeholder?: string
    size?: 'sm' | 'md' | 'lg'
    disabled?: boolean
    error?: boolean
    emptyText?: string
    className?: string
    style?: React.CSSProperties
}

function SelectDropdownPortal<T extends string | number>({
    triggerRef,
    options,
    searchable,
    emptyText,
    selectedArray,
    onSelect,
    onClose,
}: {
    triggerRef: React.RefObject<HTMLDivElement | null>
    options: Array<SelectOptionOrGroup<T>>
    searchable: boolean
    emptyText: string
    selectedArray: T[]
    onSelect: (val: T) => void
    onClose: () => void
}) {
    const [query, setQuery] = useState('')
    const [coords, setCoords] = useState({ top: -9999, left: -9999, width: 160 })
    const dropRef = useRef<HTMLDivElement | null>(null)

    const matchesQuery = (opt: SelectOption<T>, q: string) => {
        const text =
            typeof opt.label === 'string' || typeof opt.label === 'number'
                ? String(opt.label)
                : String(opt.value)
        return text.toLowerCase().includes(q) || String(opt.value).toLowerCase().includes(q)
    }

    const filtered = useMemo<Array<SelectOptionOrGroup<T>>>(() => {
        if (!searchable || !query.trim()) return options
        const q = query.trim().toLowerCase()
        const out: Array<SelectOptionOrGroup<T>> = []
        for (const item of options) {
            if (isGroup(item)) {
                const sub = item.options.filter((o) => matchesQuery(o, q))
                if (sub.length > 0) out.push({ label: item.label, options: sub })
            } else if (matchesQuery(item, q)) {
                out.push(item)
            }
        }
        return out
    }, [options, searchable, query])

    useLayoutEffect(() => {
        if (!triggerRef.current || !dropRef.current) return
        const tr = triggerRef.current.getBoundingClientRect()
        const dr = dropRef.current.getBoundingClientRect()
        const pos = computeFloatingPosition(tr, dr, 'bottom-start', 4)
        setCoords({ top: pos.top, left: pos.left, width: Math.max(tr.width, 140) })
    }, [triggerRef, filtered.length])

    useEffect(() => {
        const onDocDown = (e: MouseEvent) => {
            const target = e.target as Node
            if (triggerRef.current?.contains(target) || dropRef.current?.contains(target)) return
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

    const renderOption = (opt: SelectOption<T>) => {
        const isSelected = selectedArray.includes(opt.value)
        return (
            <button
                key={String(opt.value)}
                type="button"
                disabled={opt.disabled}
                className={`${s.option} ${isSelected ? s.selected : ''}`}
                onClick={() => onSelect(opt.value)}
            >
                <span>{opt.label}</span>
                {isSelected && <Check size={13} />}
            </button>
        )
    }

    return createPortal(
        <div
            ref={dropRef}
            className={s.dropdown}
            style={{ top: coords.top, left: coords.left, minWidth: coords.width }}
        >
            {searchable && (
                <div className={s.searchBox}>
                    <Input
                        size="sm"
                        value={query}
                        onValueChange={setQuery}
                        placeholder="搜索..."
                        autoFocus
                    />
                </div>
            )}
            <div className={s.list}>
                {filtered.length === 0 ? (
                    <div className={s.emptyOpt}>{emptyText}</div>
                ) : (
                    filtered.map((item, idx) =>
                        isGroup(item) ? (
                            <div key={`grp-${idx}`}>
                                <div className={s.groupLabel}>{item.label}</div>
                                {item.options.map(renderOption)}
                            </div>
                        ) : (
                            renderOption(item)
                        ),
                    )
                )}
            </div>
        </div>,
        document.body,
    )
}

export function Select<T extends string | number = string | number>({
    value,
    onValueChange,
    options,
    multiple = false,
    searchable = false,
    allowClear = false,
    placeholder = '请选择',
    size = 'md',
    disabled = false,
    error = false,
    emptyText = '暂无选项',
    className,
    style,
}: SelectProps<T>) {
    const [open, setOpen] = useState(false)
    const triggerRef = useRef<HTMLDivElement | null>(null)

    const flatOptions = useMemo<Array<SelectOption<T>>>(() => {
        const list: Array<SelectOption<T>> = []
        for (const item of options) {
            if (isGroup(item)) list.push(...item.options)
            else list.push(item)
        }
        return list
    }, [options])

    const selectedArray: T[] = multiple
        ? Array.isArray(value)
            ? value
            : []
        : value !== undefined && value !== null
          ? [value as T]
          : []

    const hasValue = selectedArray.length > 0

    const toggleOption = (optVal: T) => {
        if (multiple) {
            const next = selectedArray.includes(optVal)
                ? selectedArray.filter((v) => v !== optVal)
                : [...selectedArray, optVal]
            onValueChange?.(next)
        } else {
            onValueChange?.(optVal)
            setOpen(false)
        }
    }

    const renderValue = () => {
        if (!hasValue) return <span className={s.placeholder}>{placeholder}</span>
        if (multiple) {
            return selectedArray.map((val) => {
                const found = flatOptions.find((o) => o.value === val)
                return (
                    <span key={String(val)} className={s.chip}>
                        <span>{found ? found.label : String(val)}</span>
                        <button
                            type="button"
                            className={s.chipClose}
                            onClick={(e) => {
                                e.stopPropagation()
                                onValueChange?.(selectedArray.filter((v) => v !== val))
                            }}
                        >
                            <X size={11} />
                        </button>
                    </span>
                )
            })
        }
        const found = flatOptions.find((o) => o.value === selectedArray[0])
        return <span className={s.singleText}>{found ? found.label : String(selectedArray[0])}</span>
    }

    return (
        <>
            <div
                ref={triggerRef}
                role="combobox"
                aria-expanded={open}
                tabIndex={disabled ? -1 : 0}
                className={[
                    s.trigger,
                    size !== 'md' ? s[size] : '',
                    open ? s.open : '',
                    disabled ? s.disabled : '',
                    error ? s.error : '',
                    className || '',
                ]
                    .filter(Boolean)
                    .join(' ')}
                style={style}
                onClick={() => {
                    if (!disabled) setOpen((v) => !v)
                }}
                onKeyDown={(e) => {
                    if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        setOpen((v) => !v)
                    }
                }}
            >
                <div className={s.valueArea}>{renderValue()}</div>
                <div className={s.icons}>
                    {allowClear && hasValue && !disabled && (
                        <button
                            type="button"
                            className={s.clearBtn}
                            onClick={(e) => {
                                e.stopPropagation()
                                onValueChange?.(multiple ? [] : undefined)
                            }}
                            aria-label="Clear"
                        >
                            <X size={13} />
                        </button>
                    )}
                    <ChevronDown size={14} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform 0.15s' }} />
                </div>
            </div>
            {open && (
                <SelectDropdownPortal
                    triggerRef={triggerRef}
                    options={options}
                    searchable={searchable}
                    emptyText={emptyText}
                    selectedArray={selectedArray}
                    onSelect={toggleOption}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    )
}
