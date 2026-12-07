import React from 'react'
import s from './Navigation.module.less'

export interface SegmentedOption<T = string> {
    label: React.ReactNode
    value: T
    icon?: React.ReactNode
    disabled?: boolean
}

export function Segmented<T extends string | number = string>({
    options,
    value,
    onValueChange,
    size = 'md',
    block = false,
    className,
}: {
    options: Array<SegmentedOption<T> | T>
    value?: T
    onValueChange?: (val: T) => void
    size?: 'sm' | 'md'
    block?: boolean
    className?: string
}) {
    const normalized: Array<SegmentedOption<T>> = options.map((o) =>
        typeof o === 'object' && o !== null && 'value' in o ? o : { label: String(o), value: o },
    )

    return (
        <div className={`${s.segmented} ${block ? s.block : ''} ${className || ''}`}>
            {normalized.map((opt) => {
                const active = opt.value === value
                return (
                    <button
                        key={String(opt.value)}
                        type="button"
                        disabled={opt.disabled}
                        onClick={() => onValueChange?.(opt.value)}
                        className={`${s.segItem} ${active ? s.active : ''} ${size === 'sm' ? s.sm : ''}`}
                    >
                        {opt.icon}
                        <span>{opt.label}</span>
                    </button>
                )
            })}
        </div>
    )
}
