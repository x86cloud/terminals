import React, { useRef, useEffect, useState, useMemo } from 'react'
import { Dropdown, Button, Tooltip, type DropdownItem } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { X, ChevronDown, Check, ExternalLink } from 'lucide-react'
import s from './TabBar.module.less'

export interface TabItem {
    key: string
    label: React.ReactNode
    icon?: React.ReactNode
    closable?: boolean // 默认为 true
    detachable?: boolean
    dotOn?: boolean
    dotStatus?: 'connected' | 'reconnecting' | 'disconnected'
    extra?: React.ReactNode
    disabled?: boolean
}

export interface TabBarProps {
    items: TabItem[]
    activeKey: string | null
    onChange: (key: string) => void
    onClose?: (key: string) => void
    onDetach?: (key: string, pos?: { screenX: number; screenY: number }) => void
    onCloseAll?: () => void
    onCloseLeft?: (key: string) => void
    onCloseRight?: (key: string) => void
    extraRight?: React.ReactNode
    className?: string
    style?: React.CSSProperties
    size?: 'small' | 'middle'
    variant?: 'line' | 'chrome'
    insetLeft?: boolean
}

export default function TabBar({
    items,
    activeKey,
    onChange,
    onClose,
    onDetach,
    onCloseAll,
    onCloseLeft,
    onCloseRight,
    extraRight,
    className = '',
    style,
    size = 'middle',
    variant = 'line',
    insetLeft = false,
}: TabBarProps) {
    const { t } = useTranslation('common')
    const scrollRef = useRef<HTMLDivElement>(null)
    const tabRefs = useRef<Record<string, HTMLDivElement | null>>({})
    const [hasOverflow, setHasOverflow] = useState(false)
    const [dragPreview, setDragPreview] = useState<{
        key: string
        label: React.ReactNode
        icon?: React.ReactNode
        x: number
        y: number
        readyToDetach: boolean
    } | null>(null)
    const suppressClickKeyRef = useRef<string | null>(null)
    const dragCleanupRef = useRef<(() => void) | null>(null)

    useEffect(() => {
        return () => {
            dragCleanupRef.current?.()
            dragCleanupRef.current = null
        }
    }, [])

    useEffect(() => {
        const activeKeys = new Set(items.map((it) => it.key))
        for (const k of Object.keys(tabRefs.current)) {
            if (!activeKeys.has(k)) {
                delete tabRefs.current[k]
            }
        }
    }, [items])

    // 监听容器大小和内容宽度以检测是否溢出
    useEffect(() => {
        const el = scrollRef.current
        if (!el) return

        const checkOverflow = () => {
            if (!scrollRef.current) return
            const next = scrollRef.current.scrollWidth > scrollRef.current.clientWidth + 1
            setHasOverflow((prev) => (prev !== next ? next : prev))
        }

        checkOverflow()
        const ro = new ResizeObserver(() => {
            checkOverflow()
        })
        ro.observe(el)
        return () => ro.disconnect()
    }, [items.length])

    // 当 activeKey 变化且页签不在可见区域时自动滚动至视口可见
    useEffect(() => {
        const container = scrollRef.current
        const el = activeKey ? tabRefs.current[activeKey] : null
        if (!container || !el) return
        const cRect = container.getBoundingClientRect()
        const eRect = el.getBoundingClientRect()
        if (eRect.left < cRect.left || eRect.right > cRect.right) {
            el.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest',
                inline: 'nearest',
            })
        }
    }, [activeKey])

    // 鼠标滚轮横向滚动
    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
        if (scrollRef.current && e.deltaY !== 0) {
            scrollRef.current.scrollLeft += e.deltaY
        }
    }

    // 内部通用关闭逻辑
    const executeClose = (key: string) => {
        onClose?.(key)
    }

    const executeCloseAll = () => {
        if (onCloseAll) {
            onCloseAll()
        } else if (onClose) {
            items.filter((i) => i.closable !== false).forEach((i) => onClose(i.key))
        }
    }

    const executeCloseLeft = (targetKey: string) => {
        if (onCloseLeft) {
            onCloseLeft(targetKey)
        } else if (onClose) {
            const idx = items.findIndex((i) => i.key === targetKey)
            if (idx > 0) {
                items
                    .slice(0, idx)
                    .filter((i) => i.closable !== false)
                    .forEach((i) => onClose(i.key))
            }
        }
    }

    const executeCloseRight = (targetKey: string) => {
        if (onCloseRight) {
            onCloseRight(targetKey)
        } else if (onClose) {
            const idx = items.findIndex((i) => i.key === targetKey)
            if (idx >= 0 && idx < items.length - 1) {
                items
                    .slice(idx + 1)
                    .filter((i) => i.closable !== false)
                    .forEach((i) => onClose(i.key))
            }
        }
    }

    // 构建右键上下文菜单
    const getContextMenuItems = (item: TabItem, index: number): DropdownItem[] => {
        const isClosable = item.closable !== false
        const isDetachable = !!onDetach && item.detachable === true
        const hasLeftClosable = items.slice(0, index).some((i) => i.closable !== false)
        const hasRightClosable = items.slice(index + 1).some((i) => i.closable !== false)
        const hasAnyClosable = items.some((i) => i.closable !== false)

        const menuList: DropdownItem[] = []
        if (isDetachable) {
            menuList.push(
                {
                    key: 'detach',
                    icon: <ExternalLink size={13} />,
                    label: t('openInNewWindow', '独立窗口打开'),
                    onClick: () => onDetach?.(item.key),
                },
                {
                    key: 'detach-div',
                    divider: true,
                }
            )
        }

        menuList.push(
            {
                key: 'close',
                label: t('close', '关闭'),
                disabled: !isClosable,
                onClick: () => executeClose(item.key),
            },
            {
                key: 'closeAll',
                label: t('closeAll', '全部关闭'),
                disabled: !hasAnyClosable,
                onClick: () => executeCloseAll(),
            },
            {
                key: 'closeLeft',
                label: t('closeLeft', '关闭左侧'),
                disabled: !hasLeftClosable,
                onClick: () => executeCloseLeft(item.key),
            },
            {
                key: 'closeRight',
                label: t('closeRight', '关闭右侧'),
                disabled: !hasRightClosable,
                onClick: () => executeCloseRight(item.key),
            }
        )
        return menuList
    }

    const handleTabMouseDown = (e: React.MouseEvent<HTMLDivElement>, item: TabItem) => {
        if (e.button !== 0 || item.disabled || !onDetach || !item.detachable) return
        const targetEl = e.target as HTMLElement | null
        if (targetEl?.closest('button')) return

        const startX = e.clientX
        const startY = e.clientY
        let dragging = false
        let canDetach = false

        const onMouseMove = (ev: MouseEvent) => {
            const dx = ev.clientX - startX
            const dy = ev.clientY - startY
            if (!dragging && Math.hypot(dx, dy) > 8) {
                dragging = true
                suppressClickKeyRef.current = item.key
            }
            if (!dragging) return

            const rect = scrollRef.current?.getBoundingClientRect()
            canDetach =
                !rect ||
                ev.clientY > rect.bottom + 28 ||
                ev.clientY < rect.top - 28 ||
                ev.clientX < rect.left - 32 ||
                ev.clientX > rect.right + 32

            setDragPreview({
                key: item.key,
                label: item.label,
                icon: item.icon,
                x: ev.clientX,
                y: ev.clientY,
                readyToDetach: canDetach,
            })
        }

        const cleanup = () => {
            window.removeEventListener('mousemove', onMouseMove)
            window.removeEventListener('mouseup', onMouseUp)
            if (dragCleanupRef.current === cleanup) {
                dragCleanupRef.current = null
            }
        }

        const onMouseUp = (ev: MouseEvent) => {
            cleanup()
            setDragPreview(null)
            if (dragging && canDetach) {
                onDetach(item.key, { screenX: ev.screenX, screenY: ev.screenY })
            }
            if (dragging) {
                window.setTimeout(() => {
                    if (suppressClickKeyRef.current === item.key) {
                        suppressClickKeyRef.current = null
                    }
                }, 60)
            }
        }

        dragCleanupRef.current?.()
        dragCleanupRef.current = cleanup
        window.addEventListener('mousemove', onMouseMove)
        window.addEventListener('mouseup', onMouseUp)
    }

    const renderTabDot = (item: TabItem) => {
        if (item.dotStatus === undefined && item.dotOn === undefined) {
            return null
        }
        let statusClass = ''
        if (item.dotStatus === 'reconnecting') {
            statusClass = ' ' + s.reconnecting
        } else if (item.dotStatus === 'disconnected') {
            statusClass = ' ' + s.disconnected
        } else if (item.dotStatus === 'connected' || item.dotOn) {
            statusClass = ' ' + s.on
        }
        return <span className={`${s.dot}${statusClass}`} />
    }

    // 构建右侧下拉溢出菜单
    const overflowMenuItems: DropdownItem[] = useMemo(() => {
        return items.map((item) => {
            const isActive = item.key === activeKey
            const isClosable = item.closable !== false

            return {
                key: item.key,
                label: (
                    <div className={s.dropdownMenuItem}>
                        <div className={s.itemLeft}>
                            {item.icon}
                            {renderTabDot(item)}
                            <span className={s.itemTitle} style={{ fontWeight: isActive ? 600 : 400 }}>
                                {item.label}
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {isActive && <Check size={13} style={{ color: 'var(--accent)' }} />}
                            {isClosable && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className={s.tabCloseBtn}
                                    icon={<X size={10} />}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        executeClose(item.key)
                                    }}
                                />
                            )}
                        </div>
                    </div>
                ),
                onClick: () => onChange(item.key),
            }
        })
    }, [items, activeKey])

    const rootClasses = [
        s.container,
        s[size],
        variant === 'chrome' ? s.chrome : '',
        insetLeft ? s.insetLeft : '',
        className,
    ]
        .filter(Boolean)
        .join(' ')

    return (
        <div className={rootClasses} style={style}>
            {/* 可滚动 Tab 区域 */}
            <div className={s.scrollArea} ref={scrollRef} onWheel={handleWheel} role="tablist">
                {items.map((item, index) => {
                    const isActive = item.key === activeKey
                    const isClosable = item.closable !== false

                    return (
                        <Dropdown
                            key={item.key}
                            items={getContextMenuItems(item, index)}
                            trigger="contextMenu"
                            triggerClassName={`${s.tabTrigger}${isActive ? ' ' + s.activeTrigger : ''}`}
                        >
                            <div
                                ref={(el) => { tabRefs.current[item.key] = el }}
                                role="tab"
                                aria-selected={isActive}
                                className={`${s.tabItem}${isActive ? ' ' + s.active : ''}${item.disabled ? ' ' + s.disabled : ''}${
                                    dragPreview?.key === item.key ? ' ' + s.dragging : ''
                                }`}
                                onMouseDown={(e) => handleTabMouseDown(e, item)}
                                onClick={() => {
                                    if (suppressClickKeyRef.current === item.key) {
                                        suppressClickKeyRef.current = null
                                        return
                                    }
                                    if (!item.disabled) onChange(item.key)
                                }}
                            >
                                {item.icon}
                                {renderTabDot(item)}
                                <span className={s.tabTitle}>{item.label}</span>
                                {item.extra}
                                {isClosable && <Button
                                    size="sm"
                                    variant="ghost"
                                    className={s.tabCloseBtn}
                                    icon={<X size={11} />}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        executeClose(item.key)
                                    }}
                                />}
                            </div>
                        </Dropdown>
                    )
                })}
            </div>

            {/* 右侧操作区：溢出下拉菜单 + 自定义额外操作 */}
            {(hasOverflow || extraRight) && (
                <div className={s.actionArea}>
                    {hasOverflow && (
                        <Dropdown
                            items={overflowMenuItems}
                            trigger="click"
                            placement="bottom-end"
                        >
                            <Tooltip content={t('viewAllTabs', '查看全部标签页')}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className={s.moreBtn}
                                    icon={<ChevronDown size={14} />}
                                />
                            </Tooltip>
                        </Dropdown>
                    )}
                    {extraRight}
                </div>
            )}

            {dragPreview && (
                <div
                    className={`${s.dragGhost}${dragPreview.readyToDetach ? ' ' + s.ready : ''}`}
                    style={{
                        left: `${dragPreview.x + 12}px`,
                        top: `${dragPreview.y + 12}px`,
                    }}
                >
                    <div className={s.dragGhostTab}>
                        {dragPreview.icon}
                        <span className={s.dragGhostTitle}>{dragPreview.label}</span>
                    </div>
                    {dragPreview.readyToDetach && (
                        <div className={s.dragGhostHint}>
                            <ExternalLink size={11} />
                            <span>{t('releaseToDetachWindow', '松开以在独立窗口打开')}</span>
                        </div>
                    )}
                </div>
            )}
        </div>
    )
}
