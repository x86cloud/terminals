import React, { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import s from './Navigation.module.less'

export interface CollapseItem {
    key: string
    label: React.ReactNode
    children: React.ReactNode
    extra?: React.ReactNode
}

export function Collapse({
    items,
    activeKeys: controlledKeys,
    defaultActiveKeys = [],
    onChange,
    bordered = true,
    className,
}: {
    items: CollapseItem[]
    activeKeys?: string[]
    defaultActiveKeys?: string[]
    onChange?: (keys: string[]) => void
    bordered?: boolean
    className?: string
}) {
    const [uncontrolledKeys, setUncontrolledKeys] = useState<string[]>(defaultActiveKeys)
    const activeKeys = controlledKeys !== undefined ? controlledKeys : uncontrolledKeys

    const toggle = (key: string) => {
        const next = activeKeys.includes(key)
            ? activeKeys.filter((k) => k !== key)
            : [...activeKeys, key]
        if (controlledKeys === undefined) setUncontrolledKeys(next)
        onChange?.(next)
    }

    return (
        <div className={`${s.collapse} ${!bordered ? s.borderless : ''} ${className || ''}`}>
            {items.map((item) => {
                const open = activeKeys.includes(item.key)
                return (
                    <div key={item.key} className={s.collapseItem}>
                        <button type="button" className={s.collapseHeader} onClick={() => toggle(item.key)}>
                            <ChevronRight
                                size={14}
                                style={{
                                    transform: open ? 'rotate(90deg)' : undefined,
                                    transition: 'transform 0.15s',
                                    flexShrink: 0,
                                }}
                            />
                            <span style={{ flex: 1, minWidth: 0 }}>{item.label}</span>
                            {item.extra}
                        </button>
                        {open && <div className={s.collapseBody}>{item.children}</div>}
                    </div>
                )
            })}
        </div>
    )
}
