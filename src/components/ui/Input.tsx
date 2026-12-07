import React, { useState } from 'react'
import { Eye, EyeOff, X } from 'lucide-react'
import s from './Input.module.less'

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> {
    size?: 'sm' | 'md' | 'lg'
    prefix?: React.ReactNode
    suffix?: React.ReactNode
    allowClear?: boolean
    error?: boolean
    onValueChange?: (value: string) => void
    onPressEnter?: (e: React.KeyboardEvent<HTMLInputElement>) => void
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
    (
        {
            size = 'md',
            prefix,
            suffix,
            allowClear = false,
            error = false,
            disabled = false,
            className,
            style,
            value,
            onChange,
            onValueChange,
            onPressEnter,
            onKeyDown,
            ...rest
        },
        ref,
    ) => {
        const showClear = allowClear && !disabled && value !== undefined && String(value).length > 0

        const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
            onChange?.(e)
            onValueChange?.(e.target.value)
        }

        const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                onPressEnter?.(e)
            }
            onKeyDown?.(e)
        }

        const handleClear = () => {
            onValueChange?.('')
            if (onChange) {
                const synthetic = { target: { value: '' } } as React.ChangeEvent<HTMLInputElement>
                onChange(synthetic)
            }
        }

        const wrapClasses = [
            s.wrap,
            size !== 'md' ? s[size] : '',
            error ? s.error : '',
            disabled ? s.disabled : '',
            className || '',
        ]
            .filter(Boolean)
            .join(' ')

        return (
            <div className={wrapClasses} style={style}>
                {prefix && <span className={s.affix}>{prefix}</span>}
                <input
                    ref={ref}
                    disabled={disabled}
                    value={value}
                    onChange={handleChange}
                    onKeyDown={handleKeyDown}
                    className={s.input}
                    {...rest}
                />
                {showClear && (
                    <button
                        type="button"
                        className={s.actionBtn}
                        onClick={handleClear}
                        tabIndex={-1}
                        aria-label="Clear"
                    >
                        <X size={13} />
                    </button>
                )}
                {suffix && <span className={s.affix}>{suffix}</span>}
            </div>
        )
    },
)

Input.displayName = 'Input'

export const PasswordInput = React.forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(
    ({ suffix, ...rest }, ref) => {
        const [visible, setVisible] = useState(false)
        return (
            <Input
                ref={ref}
                type={visible ? 'text' : 'password'}
                suffix={
                    <>
                        {suffix}
                        <button
                            type="button"
                            className={s.actionBtn}
                            onClick={() => setVisible((v) => !v)}
                            tabIndex={-1}
                            aria-label={visible ? 'Hide password' : 'Show password'}
                        >
                            {visible ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                    </>
                }
                {...rest}
            />
        )
    },
)

PasswordInput.displayName = 'PasswordInput'

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
    error?: boolean
    onValueChange?: (value: string) => void
    onPressEnter?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
    ({ error = false, className, onChange, onValueChange, onPressEnter, onKeyDown, ...rest }, ref) => {
        const classes = [s.textarea, error ? s.error : '', className || ''].filter(Boolean).join(' ')
        return (
            <textarea
                ref={ref}
                className={classes}
                onChange={(e) => {
                    onChange?.(e)
                    onValueChange?.(e.target.value)
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        onPressEnter?.(e)
                    }
                    onKeyDown?.(e)
                }}
                {...rest}
            />
        )
    },
)

Textarea.displayName = 'Textarea'
