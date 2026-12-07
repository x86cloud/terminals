import React, { useState, useMemo, useRef, useEffect } from 'react'
import { Input, Button, Segmented, Select, Tooltip, Dropdown, toast, type DropdownItem } from '@/components/ui'
import { Folder, Table as TableIcon, Search, RotateCw, Download, Plus, Database, Trash2, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { RedisKeysResult, RedisSessionInfo, RedisValue } from '@/types'
import { KeyTreeNode, TYPE_COLOR, TYPE_SHORT_LABEL, buildKeyTree } from '@/pages/redis/redisTypes'
import KeyItemTree from '@/pages/redis/KeyItemTree'
import KeyHeader from '@/pages/redis/KeyHeader'
import RedisCliDrawer from '@/pages/redis/RedisCliDrawer'
import StringViewer from '@/pages/redis/viewers/StringViewer'
import HashViewer from '@/pages/redis/viewers/HashViewer'
import ListViewer from '@/pages/redis/viewers/ListViewer'
import SetViewer from '@/pages/redis/viewers/SetViewer'
import ZSetViewer from '@/pages/redis/viewers/ZSetViewer'
import StreamViewer from '@/pages/redis/viewers/StreamViewer'
import { appStorage, StorageKey } from '@/utils/storage'
import { copyText } from '@/utils'
import k from '@/pages/redis/KeysTab.module.less'

interface KeysTabProps {
    session: RedisSessionInfo
    pattern: string
    setPattern: (p: string) => void
    data: RedisKeysResult
    selected: string
    value: RedisValue | null
    editor: string
    setEditor: (e: string) => void
    ttl: number
    setTtl: (t: number) => void
    db: number
    dbInput: string
    setDbInput: (v: string) => void
    viewMode: 'tree' | 'flat'
    setViewMode: (v: 'tree' | 'flat') => void
    expandedKeys: Set<string>
    toggleExpand: (nodeKey: string) => void
    keyTree: KeyTreeNode[]
    cliInput: string
    setCliInput: (v: string) => void
    cliResult: string
    setCliResult: (v: string) => void
    loadKeys: (reset?: boolean) => Promise<void>
    loadValue: (key: string) => Promise<void>
    switchDb: (target?: number) => Promise<void>
    saveValue: () => Promise<void>
    delKey: (keyName?: string) => void
    onKeyDeleted?: (keyName: string) => void
    delFolder: (node: KeyTreeNode) => void
    runRaw: (cmd: string) => Promise<string | undefined>
    flash?: (m: string) => void
    onOpenCreateKey?: () => void
}

function KeysTabInner({
    session,
    pattern,
    setPattern,
    data,
    selected,
    value,
    db,
    switchDb,
    viewMode,
    setViewMode,
    expandedKeys,
    toggleExpand,
    keyTree,
    loadKeys,
    loadValue,
    delKey,
    onKeyDeleted,
    delFolder,
    runRaw,
    flash,
    onOpenCreateKey,
}: KeysTabProps) {
    const { t } = useTranslation('redis')
    // Sidebar width resize state
    const [sidebarWidth, setSidebarWidth] = useState(() => {
        return appStorage.getNumber(StorageKey.RedisSidebarWidth, 320)
    })
    const [isDragging, setIsDragging] = useState(false)
    const isDraggingRef = useRef(false)
    const startXRef = useRef(0)
    const startWidthRef = useRef(320)
    const currentWidthRef = useRef(sidebarWidth)
    currentWidthRef.current = sidebarWidth

    // Local filter state
    const [localFilter, setLocalFilter] = useState('')
    const [loadingMore, setLoadingMore] = useState(false)
    const loadingMoreRef = useRef(false)
    const [flatLimit, setFlatLimit] = useState(200)

    useEffect(() => {
        if (!isDragging) return

        const onMouseMove = (moveEvent: MouseEvent) => {
            const delta = moveEvent.clientX - startXRef.current
            const nextW = Math.max(240, Math.min(650, startWidthRef.current + delta))
            currentWidthRef.current = nextW
            setSidebarWidth(nextW)
        }

        const onMouseUp = () => {
            isDraggingRef.current = false
            setIsDragging(false)
            appStorage.set(StorageKey.RedisSidebarWidth, currentWidthRef.current)
        }

        window.addEventListener('mousemove', onMouseMove)
        window.addEventListener('mouseup', onMouseUp)
        return () => {
            window.removeEventListener('mousemove', onMouseMove)
            window.removeEventListener('mouseup', onMouseUp)
        }
    }, [isDragging])

    const handleMouseDown = (e: React.MouseEvent) => {
        isDraggingRef.current = true
        setIsDragging(true)
        startXRef.current = e.clientX
        startWidthRef.current = sidebarWidth
    }

    // Filter keys locally
    const filteredKeyItems = useMemo(() => {
        const list = Array.isArray(data.keys) ? data.keys : []
        if (!localFilter.trim()) return list
        const query = localFilter.toLowerCase().trim()
        return list.filter((item) => {
            const keyName = typeof item === 'string' ? item : item?.key || ''
            return keyName.toLowerCase().includes(query)
        })
    }, [data.keys, localFilter])

    // Filtered tree when localFilter is present
    const displayTree = useMemo(() => {
        if (!localFilter.trim()) return keyTree
        return buildKeyTree(filteredKeyItems, ':')
    }, [keyTree, localFilter, filteredKeyItems])

    const copyKeyName = async (keyName: string) => {
        if (await copyText(keyName)) {
            toast.success(t('keys.copiedKey'))
        }
    }

    return (
        <div className={k.body}>
            <div className={k.keysContent}>
                {/* Left Sidebar */}
                <div className={k.redisSide} style={{ width: sidebarWidth }}>
                    <div className={k.redisSideHead}>
                        <div className={k.dbRow}>
                            <Select
                                size="sm"
                                value={db}
                                onValueChange={(v) => switchDb(v)}
                                options={Array.from({ length: 16 }, (_, i) => ({ value: i, label: `DB ${i}` }))}
                                className={k.dbSelect}
                            />
                            <span className={k.redisDbCount} title={`${data.keys.length} / ${session.dbSize || 0}`}>
                                {data.keys.length} / {session.dbSize || 0}
                            </span>
                        </div>
                        <div className={k.sideActions}>
                            {onOpenCreateKey && (
                                <Tooltip content={t('keys.addKey')}>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        icon={<Plus size={13} />}
                                        onClick={onOpenCreateKey}
                                    />
                                </Tooltip>
                            )}
                            <Tooltip content={t('keys.reload')}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={<RotateCw size={13} />}
                                    onClick={() => loadKeys(true)}
                                />
                            </Tooltip>
                            {String(data.cursor) !== '0' && (
                                <Tooltip content={t('keys.more')}>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        loading={loadingMore}
                                        disabled={loadingMore}
                                        icon={<Download size={13} />}
                                        onClick={async () => {
                                            if (loadingMoreRef.current) return
                                            loadingMoreRef.current = true
                                            setLoadingMore(true)
                                            try {
                                                await loadKeys(false)
                                            } finally {
                                                loadingMoreRef.current = false
                                                setLoadingMore(false)
                                            }
                                        }}
                                    >
                                        {t('keys.more')}
                                    </Button>
                                </Tooltip>
                            )}
                        </div>
                    </div>

                    <div className={k.searchBar}>
                        <Input
                            size="sm"
                            placeholder={t('keys.searchPlaceholder')}
                            value={localFilter || (pattern !== '*' ? pattern : '')}
                            prefix={<Search size={12} style={{ color: 'var(--text-dim)' }} />}
                            allowClear
                            onChange={(e) => {
                                const val = e.target.value
                                setLocalFilter(val)
                                setPattern(val ? (val.includes('*') ? val : `*${val}*`) : '*')
                            }}
                            onPressEnter={() => loadKeys(true)}
                            className={k.searchInput}
                        />
                        <Segmented
                            size="sm"
                            value={viewMode}
                            onValueChange={(v) => setViewMode(v as 'tree' | 'flat')}
                            options={[
                                { value: 'tree', label: <Folder size={12} /> },
                                { value: 'flat', label: <TableIcon size={12} /> },
                            ]}
                        />
                    </div>

                    <div
                        className={k.redisKeys}
                        onScroll={(e) => {
                            if (viewMode !== 'flat') return
                            const el = e.currentTarget
                            if (el.scrollHeight - el.scrollTop - el.clientHeight < 120 && flatLimit < filteredKeyItems.length) {
                                setFlatLimit((prev) => prev + 200)
                            }
                        }}
                    >
                        {filteredKeyItems.length === 0 && (
                            <div className={k.redisEmpty}>
                                <span>{data.keys.length === 0 ? t('keys.noKeys') : t('keys.noMatches')}</span>
                                {data.keys.length === 0 && onOpenCreateKey && (
                                    <Button size="sm" variant="primary" icon={<Plus size={12} />} onClick={onOpenCreateKey}>
                                        {t('keys.addKey')}
                                    </Button>
                                )}
                            </div>
                        )}
                        {filteredKeyItems.length > 0 && (
                            viewMode === 'flat' ? (
                                <>
                                    {filteredKeyItems.slice(0, flatLimit).map((item) => {
                                    const keyName = typeof item === 'string' ? item : item.key
                                    const itemType = typeof item === 'object' ? item.type : undefined
                                    const typeStyle = itemType ? TYPE_COLOR[itemType] : null
                                    const isSelected = keyName === selected

                                    const contextMenu: DropdownItem[] = [
                                        {
                                            key: 'copy',
                                            label: t('keys.copyKey'),
                                            icon: <Copy size={13} />,
                                            onClick: () => copyKeyName(keyName),
                                        },
                                        {
                                            key: 'divider',
                                            divider: true,
                                        },
                                        {
                                            key: 'delete',
                                            danger: true,
                                            label: t('keys.deleteKey'),
                                            icon: <Trash2 size={13} />,
                                            onClick: () => delKey(keyName),
                                        },
                                    ]

                                    return (
                                        <Dropdown key={keyName} items={contextMenu} trigger="contextMenu">
                                            <div
                                                className={`${k.redisKey} ${isSelected ? k.active : ''}`}
                                                onClick={() => loadValue(keyName)}
                                                title={keyName}
                                            >
                                                <span className={k.keyLabel}>{keyName}</span>
                                                {itemType && typeStyle && (
                                                    <span
                                                        className={k.typePill}
                                                        style={{
                                                            backgroundColor: typeStyle.bg,
                                                            color: typeStyle.text,
                                                            border: `1px solid ${typeStyle.border}`,
                                                        }}
                                                    >
                                                        {TYPE_SHORT_LABEL[itemType] || itemType.toUpperCase()}
                                                    </span>
                                                )}
                                                <Tooltip content={t('keys.deleteKeyTooltip', { key: keyName })}>
                                                    <button
                                                        type="button"
                                                        className={k.keyDelBtn}
                                                        onClick={(e) => {
                                                            e.stopPropagation()
                                                            delKey(keyName)
                                                        }}
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </Tooltip>
                                            </div>
                                        </Dropdown>
                                    )
                                    })}
                                    {filteredKeyItems.length > flatLimit && (
                                        <div style={{ padding: '6px 8px', textAlign: 'center' }}>
                                            <Button size="sm" variant="link" onClick={() => setFlatLimit((n) => n + 200)}>
                                                {t('keys.more')} ({filteredKeyItems.length - flatLimit})
                                            </Button>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <KeyItemTree
                                    nodes={displayTree}
                                    selected={selected}
                                    expandedKeys={expandedKeys}
                                    onToggleExpand={toggleExpand}
                                    onSelectKey={loadValue}
                                    onDeleteFolder={delFolder}
                                    onDeleteKey={delKey}
                                />
                            )
                        )}
                    </div>
                </div>

                {/* Resizable Divider */}
                <div
                    className={`${k.splitResizer} ${isDragging ? k.dragging : ''}`}
                    onMouseDown={handleMouseDown}
                />

                {/* Right Main Content */}
                <div className={k.redisMain}>
                    {selected && value ? (
                        <>
                            <KeyHeader
                                session={session}
                                selected={selected}
                                value={value}
                                onReload={() => loadValue(selected)}
                                onKeyRenamed={(newKey) => {
                                    loadKeys(true)
                                    loadValue(newKey)
                                }}
                                onKeyDeleted={() => onKeyDeleted?.(selected)}
                            />

                            {value.type === 'string' && (
                                <StringViewer
                                    session={session}
                                    selected={selected}
                                    value={value}
                                    onReload={() => loadValue(selected)}
                                    flash={flash}
                                />
                            )}

                            {value.type === 'hash' && (
                                <HashViewer
                                    session={session}
                                    selected={selected}
                                    value={value}
                                    onReload={() => loadValue(selected)}
                                    flash={flash}
                                />
                            )}

                            {value.type === 'list' && (
                                <ListViewer
                                    session={session}
                                    selected={selected}
                                    value={value}
                                    onReload={() => loadValue(selected)}
                                    flash={flash}
                                />
                            )}

                            {value.type === 'set' && (
                                <SetViewer
                                    session={session}
                                    selected={selected}
                                    value={value}
                                    onReload={() => loadValue(selected)}
                                    flash={flash}
                                />
                            )}

                            {value.type === 'zset' && (
                                <ZSetViewer
                                    session={session}
                                    selected={selected}
                                    value={value}
                                    onReload={() => loadValue(selected)}
                                    flash={flash}
                                />
                            )}

                            {value.type === 'stream' && (
                                <StreamViewer
                                    session={session}
                                    selected={selected}
                                    value={value}
                                    onReload={() => loadValue(selected)}
                                    flash={flash}
                                />
                            )}
                        </>
                    ) : (
                        <div className={k.emptyMain}>
                            <Database size={52} style={{ color: 'var(--text-faint)', opacity: 0.6 }} />
                            <div className={k.emptyTitle}>{t('keys.noKeySelectedTitle')}</div>
                            <div className={k.emptySubtitle}>
                                {t('keys.noKeySelectedDesc')}
                            </div>
                            {onOpenCreateKey && (
                                <Button variant="primary" icon={<Plus size={13} />} onClick={onOpenCreateKey}>
                                    {t('keys.createKeyBtn')}
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Bottom Dockable CLI Console */}
            <RedisCliDrawer
                session={session}
                currentDb={db}
                runRaw={runRaw}
            />
        </div>
    )
}

const KeysTab = React.memo(KeysTabInner)
export default KeysTab
