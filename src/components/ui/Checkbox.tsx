import React from 'react'
import { Check, Minus } from 'lucide-react'
import s from './Checkbox.module.less'

export interface CheckboxProps {
    checked?: boolean
    indeterminate?: boolean
    disabled?: boolean
    onCheckedChange?: (checked: boolean) => void
    children?: React.ReactNode
    className?: string
    style?: React.CSSProperties
}

export function Checkbox({
    checked = false,
    indeterminate = false,
    disabled = false,
    onCheckedChange,
    children,
    className,
    style,
}: CheckboxProps) {
    const isActive = checked || indeterminate
    return (
        <label
            className={`${s.label} ${disabled ? s.disabled : ''} ${className || ''}`}
            style={style}
        >
            <input
                type="checkbox"
                className={s.native}
                checked={checked}
                disabled={disabled}
                onChange={(e) => onCheckedChange?.(e.target.checked)}
            />
            <span className={`${s.box} ${isActive ? s.checked : ''}`}>
                {indeterminate ? <Minus size={11} strokeWidth={3} /> : checked ? <Check size={11} strokeWidth={3} /> : null}
            </span>
            {children !== undefined && <span>{children}</span>}
        </label>
    )
}

export interface CheckboxOption {
    label: React.ReactNode
    value: string | number
    disabled?: boolean
}

export function CheckboxGroup({
    options,
    value = [],
    onValueChange,
    disabled = false,
    className,
}: {
    options: CheckboxOption[]
    value?: Array<string | number>
    onValueChange?: (val: Array<string | number>) => void
    disabled?: boolean
    className?: string
}) {
    const toggle = (itemVal: string | number, next: boolean) => {
        if (next) {
            onValueChange?.([...value, itemVal])
        } else {
            onValueChange?.(value.filter((v) => v !== itemVal))
        }
    }
    return (
        <div className={`${s.group} ${className || ''}`}>
            {options.map((opt) => (
                <Checkbox
                    key={String(opt.value)}
                    checked={value.includes(opt.value)}
                    disabled={disabled || opt.disabled}
                    onCheckedChange={(c) => toggle(opt.value, c)}
                >
                    {opt.label}
                </Checkbox>
            ))}
        </div>
    )
}
