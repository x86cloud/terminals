import s from './Switch.module.less'

export interface SwitchProps {
    checked?: boolean
    defaultChecked?: boolean
    disabled?: boolean
    size?: 'sm' | 'md'
    onCheckedChange?: (checked: boolean) => void
    className?: string
    ariaLabel?: string
}

export function Switch({
    checked = false,
    disabled = false,
    size = 'md',
    onCheckedChange,
    className,
    ariaLabel,
}: SwitchProps) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={(e) => {
                e.stopPropagation()
                if (!disabled) onCheckedChange?.(!checked)
            }}
            className={[s.switch, size === 'sm' ? s.sm : '', checked ? s.checked : '', className || '']
                .filter(Boolean)
                .join(' ')}
        >
            <span className={s.thumb} />
        </button>
    )
}
