import React from 'react'
import { Loader2 } from 'lucide-react'
import s from './Button.module.less'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost' | 'link'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant
    size?: ButtonSize
    loading?: boolean
    icon?: React.ReactNode
    block?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    (
        {
            variant = 'secondary',
            size = 'md',
            loading = false,
            icon,
            block = false,
            disabled,
            className,
            children,
            type = 'button',
            ...rest
        },
        ref,
    ) => {
        const variantClass = variant === 'danger-ghost' ? s.dangerGhost : s[variant]
        const iconOnly = !children && children !== 0 && (icon || loading)
        const classes = [
            s.btn,
            variantClass,
            size !== 'md' ? s[size] : '',
            iconOnly ? s.iconOnly : '',
            block ? s.block : '',
            className || '',
        ]
            .filter(Boolean)
            .join(' ')

        return (
            <button
                ref={ref}
                type={type}
                disabled={disabled || loading}
                className={classes}
                {...rest}
            >
                {loading ? <Loader2 size={size === 'sm' ? 13 : 14} className={s.spinIcon} /> : icon}
                {children}
            </button>
        )
    },
)

Button.displayName = 'Button'
