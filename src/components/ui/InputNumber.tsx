import React from 'react'
import { Input } from './Input'

export interface InputNumberProps {
    value?: number | null
    onValueChange?: (value: number | null) => void
    min?: number
    max?: number
    step?: number
    precision?: number
    disabled?: boolean
    size?: 'sm' | 'md' | 'lg'
    placeholder?: string
    prefix?: React.ReactNode
    suffix?: React.ReactNode
    style?: React.CSSProperties
    className?: string
    onPressEnter?: () => void
}

export function InputNumber({
    value,
    onValueChange,
    min,
    max,
    step = 1,
    precision,
    disabled = false,
    size = 'md',
    placeholder,
    prefix,
    suffix,
    style,
    className,
    onPressEnter,
}: InputNumberProps) {
    const clamp = (n: number) => {
        let next = n
        if (min !== undefined && next < min) next = min
        if (max !== undefined && next > max) next = max
        if (precision !== undefined) next = Number(next.toFixed(precision))
        return next
    }

    return (
        <Input
            type="number"
            size={size}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            placeholder={placeholder}
            prefix={prefix}
            suffix={suffix}
            style={style}
            className={className}
            value={value === null || value === undefined ? '' : String(value)}
            onChange={(e) => {
                const raw = e.target.value
                if (raw === '') {
                    onValueChange?.(null)
                    return
                }
                const parsed = Number(raw)
                if (!Number.isNaN(parsed)) {
                    onValueChange?.(clamp(parsed))
                }
            }}
            onPressEnter={onPressEnter}
        />
    )
}

export function Slider({
    value = 0,
    min = 0,
    max = 100,
    step = 1,
    disabled = false,
    onValueChange,
    style,
}: {
    value?: number
    min?: number
    max?: number
    step?: number
    disabled?: boolean
    onValueChange?: (val: number) => void
    style?: React.CSSProperties
}) {
    return (
        <input
            type="range"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={value}
            onChange={(e) => onValueChange?.(Number(e.target.value))}
            style={{ width: '100%', accentColor: 'var(--accent)', cursor: disabled ? 'not-allowed' : 'pointer', ...style }}
        />
    )
}
