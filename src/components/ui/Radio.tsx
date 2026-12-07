import React from 'react'
import s from './Radio.module.less'

export interface RadioOption<T = string | number> {
    label: React.ReactNode
    value: T
    disabled?: boolean
}

export function RadioGroup<T extends string | number = string | number>({
    value,
    onValueChange,
    options,
    variant = 'default',
    size = 'md',
    disabled = false,
    className,
}: {
    value?: T
    onValueChange?: (val: T) => void
    options: Array<RadioOption<T>>
    variant?: 'default' | 'button'
    size?: 'sm' | 'md'
    disabled?: boolean
    className?: string
}) {
    if (variant === 'button') {
        return (
            <div role="radiogroup" className={`${s.group} ${s.buttonGroup} ${className || ''}`}>
                {options.map((opt) => {
                    const checked = opt.value === value
                    return (
                        <button
                            key={String(opt.value)}
                            type="button"
                            role="radio"
                            aria-checked={checked}
                            disabled={disabled || opt.disabled}
                            onClick={() => onValueChange?.(opt.value)}
                            className={`${s.radioBtn} ${checked ? s.checked : ''} ${size === 'sm' ? s.sm : ''}`}
                        >
                            {opt.label}
                        </button>
                    )
                })}
            </div>
        )
    }

    return (
        <div role="radiogroup" className={`${s.group} ${className || ''}`}>
            {options.map((opt) => {
                const checked = opt.value === value
                const isDisabled = disabled || opt.disabled
                return (
                    <label
                        key={String(opt.value)}
                        className={`${s.radioLabel} ${isDisabled ? s.disabled : ''}`}
                        onClick={() => {
                            if (!isDisabled) onValueChange?.(opt.value)
                        }}
                    >
                        <span className={`${s.circle} ${checked ? s.checked : ''}`}>
                            {checked && <span className={s.dot} />}
                        </span>
                        <span>{opt.label}</span>
                    </label>
                )
            })}
        </div>
    )
}
