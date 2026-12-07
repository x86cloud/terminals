import React, { useState } from 'react'
import s from './Navigation.module.less'

export interface TabItem {
    key: string
    label: React.ReactNode
    children?: React.ReactNode
    disabled?: boolean
}

export function Tabs({
    items,
    activeKey: controlledKey,
    defaultActiveKey,
    onChange,
    extra,
    className,
}: {
    items: TabItem[]
    activeKey?: string
    defaultActiveKey?: string
    onChange?: (key: string) => void
    extra?: React.ReactNode
    className?: string
}) {
    const [uncontrolledKey, setUncontrolledKey] = useState(defaultActiveKey ?? items[0]?.key ?? '')
    const activeKey = controlledKey !== undefined ? controlledKey : uncontrolledKey
    const current = items.find((i) => i.key === activeKey) ?? items[0]

    const select = (key: string) => {
        if (controlledKey === undefined) setUncontrolledKey(key)
        onChange?.(key)
    }

    return (
        <div className={`${s.tabs} ${className || ''}`}>
            <div className={s.tabBar}>
                <div className={s.tabList} role="tablist">
                    {items.map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            role="tab"
                            aria-selected={item.key === current?.key}
                            disabled={item.disabled}
                            className={`${s.tabBtn} ${item.key === current?.key ? s.active : ''}`}
                            onClick={() => select(item.key)}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
                {extra}
            </div>
            {current?.children !== undefined && <div className={s.tabPanel}>{current.children}</div>}
        </div>
    )
}
