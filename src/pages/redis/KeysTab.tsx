import React, { useState, useMemo, useRef, useEffect } from 'react'
import { Input, Button, Segmented, Select, Tooltip, Dropdown, Alert, toast, type DropdownItem } from '@/components/ui'
import { Folder, Table as TableIcon, Search, RotateCw, CornerDownLeft, Loader2, Plus, Database, Trash2, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { RedisKeysResult, RedisSessionInfo, RedisValue, RedisValueType } from '@/types'
import { KeyTreeNode, TYPE_COLOR, TYPE_LABEL, TYPE_SHORT_LABEL, buildKeyTree } from '@/pages/redis/redisTypes'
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
    scanning: boolean
    reading: boolean
    data: RedisKeysResult
    selected: string
    value: RedisValue | null
    db: number
    viewMode: 'tree' | 'flat'
    setViewMode: (v: 'tree' | 'flat') => void
    expandedKeys: Set<string>
    toggleExpand: (nodeKey: string) => void
    setExpandedKeys: React.Dispatch<React.SetStateAction<Set<string>>>
    loadKeys: (reset?: boolean, query?: string) => Promise<void>
    loadValue: (key: string) => Promise<void>
    switchDb: (target: number) => Promise<void>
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
    scanning,
    reading,
    data,
    selected,
    value,
    db,
    switchDb,
    viewMode,
    setViewMode,
    expandedKeys,
    toggleExpand,
    setExpandedKeys,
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
    const [localFilter, setLocalFilter] = useState(pattern)
    const [keyType, setKeyType] = useState('')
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
        startWidthRef.current = e.currentTarget.previousElementSibling?.clientWidth ?? sidebarWidth
    }

    const query = localFilter.trim()
    const pendingPattern = query !== pattern && /[*?\[]/.test(query)
    const counts = useMemo(() => {
        const byType = new Map<RedisValueType, number>()
        for (const item of data.keys) {
            if (typeof item !== 'string' && TYPE_LABEL[item.type]) {
                byType.set(item.type, (byType.get(item.type) ?? 0) + 1)
            }
        }
        return Array.from(byType).sort((a, b) => b[1] - a[1])
    }, [data.keys])

    const filteredKeyItems = useMemo(() => {
        // Redis handles glob syntax. Never re-filter its results as a literal substring.
        const text = query === pattern || pendingPattern ? '' : query.toLowerCase()
        return data.keys.filter(item => {
            if (keyType && (typeof item === 'string' || item.type !== keyType)) return false
            const name = typeof item === 'string' ? item : item.key
            return !text || name.toLowerCase().includes(text)
        })
    }, [data.keys, keyType, query, pattern, pendingPattern])

    const displayTree = useMemo(() => buildKeyTree(filteredKeyItems), [filteredKeyItems])
    useEffect(() => {
        setFlatLimit(200)
        if ((!query && !keyType) || pendingPattern) return
        const expand = (nodes: KeyTreeNode[], keys: Set<string>) => {
            for (const node of nodes) {
                if (node.isLeaf) continue
                keys.add(node.key)
                expand(node.children, keys)
            }
        }
        setExpandedKeys(previous => {
            const next = new Set(previous)
            expand(displayTree, next)
            return next
        })
    }, [displayTree, query, pendingPattern, keyType, setExpandedKeys])

    const updateQuery = (next: string) => {
        setLocalFilter(next)
        if (!next && (pattern || scanning)) void loadKeys(true, '')
    }

    const resetFilters = () => {
        setKeyType('')
        updateQuery('')
    }

    const scan = () => { if (!scanning) void loadKeys(true, query) }
    const filtering = !!(query || pattern || keyType)
    const more = String(data.cursor) !== '0'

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
                        <Select
                            size="sm"
                            value={db}
                            onValueChange={v => switchDb(v)}
                            options={Array.from({ length: 16 }, (_, i) => ({ value: i, label: 'DB ' + i }))}
                            className={k.dbSelect}
                        />
                        <div className={k.sideActions}>
                            <Tooltip content={t('keys.reload')}>
                                <Button size="sm" variant="ghost" icon={<RotateCw size={14} />}
                                    aria-label={t('keys.reload')} loading={scanning} onClick={scan} />
                            </Tooltip>
                            {onOpenCreateKey && (
                                <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={onOpenCreateKey}>
                                    {t('keys.addKey')}
                                </Button>
                            )}
                        </div>
                    </div>

                    <div className={k.searchBar}>
                        <Input
                            size="sm"
                            placeholder={t('keys.searchPlaceholder')}
                            aria-label={t('keys.search')}
                            value={localFilter}
                            prefix={<Search size={14} />}
                            allowClear
                            onValueChange={updateQuery}
                            onPressEnter={scan}
                            onKeyDown={e => { if (e.key === 'Escape') resetFilters() }}
                            className={k.searchInput}
                            suffix={<button type="button" className={k.scan} title={t('keys.scanHint')}
                                aria-label={t('keys.scanHint')} onClick={scan} disabled={scanning}>
                                <CornerDownLeft size={13} />
                            </button>}
                        />
                        <div className={k.filterLine}>
                            <Select<string>
                                size="sm"
                                value={keyType || 'all'}
                                onValueChange={v => setKeyType(v === 'all' ? '' : v)}
                                style={{ width: 'min(55%, 145px)' }}
                                options={[
                                    {value: 'all', label: t('keys.allTypes')},
                                    ...Object.entries(TYPE_LABEL).map(([type, label]) => ({
                                        value: type, label: label + ' · ' + (counts.find(([key]) => key === type)?.[1] ?? 0),
                                    })),
                                ]}
                            />
                            <Segmented
                                size="sm"
                                value={viewMode}
                                onValueChange={v => setViewMode(v as 'tree' | 'flat')}
                                options={[
                                    { value: 'tree', label: <Folder size={14} aria-label={t('keys.tree')} /> },
                                    { value: 'flat', label: <TableIcon size={14} aria-label={t('keys.flat')} /> },
                                ]}
                            />
                        </div>
                        {query !== pattern && (
                            <button type="button" className={k.scanHint} onClick={scan}>
                                {pendingPattern ? t('keys.globHint') : t('keys.scanHint')}
                            </button>
                        )}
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
                                <span>{scanning ? t('common:loading') : filtering ? t('keys.noMatches') : t('keys.noKeys')}</span>
                                {filtering && <Button size="sm" onClick={resetFilters}>{t('keys.reset')}</Button>}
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
                                        <Dropdown key={keyName} items={contextMenu} trigger="contextMenu" triggerClassName={k.keyDropdown}>
                                            <div
                                                className={`${k.redisKey} ${isSelected ? k.active : ''}`}
                                                tabIndex={0}
                                                onKeyDown={e => {
                                                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                                                        e.preventDefault()
                                                        loadValue(keyName)
                                                    }
                                                }}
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
                                                        aria-label={t('keys.deleteKey')}
                                                        className={k.keyDelBtn}
                                                        onClick={(e) => {
                                                            e.stopPropagation()
                                                            delKey(keyName)
                                                        }}
                                                    >
                                                        <Trash2 size={13} />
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
                    <div className={k.keyFooter} aria-live="polite">
                        <span>{filtering
                            ? t('keys.matches', {count:filteredKeyItems.length, total:data.keys.length})
                            : t('keys.loaded', {count:data.keys.length})}</span>
                        {filtering && <Button size="sm" variant="link" onClick={resetFilters}>{t('keys.reset')}</Button>}
                        {more && <Button size="sm" disabled={scanning} onClick={() => loadKeys(false)}>
                            {t('keys.more')}
                        </Button>}
                    </div>
                </div>

                {/* Resizable Divider */}
                <div
                    className={`${k.splitResizer} ${isDragging ? k.dragging : ''}`}
                    onMouseDown={handleMouseDown}
                />

                {/* Right Main Content */}
                <div className={k.redisMain}>
                    {selected && value && !reading ? (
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

                            {value.truncated && (
                                <Alert
                                    variant="warning"
                                    style={{ margin: '8px 12px 0' }}
                                    title={t('keys.truncatedWarning', {
                                        defaultValue: '数据已截断：当前仅加载 {{loaded}} / {{total}} 条记录，请勿盲目全量覆盖。',
                                        loaded: value.loadedCount ?? 0,
                                        total: value.size ?? '?',
                                    })}
                                />
                            )}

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
                    ) : reading ? (
                        <div className={k.emptyMain} role="status"><Loader2 size={22} className={k.spinner} />{selected}</div>
                    ) : (
                        <div className={k.emptyMain}>
                            <div className={k.overview}>
                                <div className={k.overviewTitle}>
                                    <span className={k.dbIcon}><Database size={21} /></span>
                                    <div>
                                        <strong>DB {db}</strong>
                                        <div>{t('keys.keyCount')} · {session.dbSize?.toLocaleString() ?? '—'}</div>
                                    </div>
                                </div>
                                {counts.length > 0 && (
                                    <>
                                        <div className={k.distributionHeading}>
                                            <strong>{t('keys.distribution')}</strong>
                                            <span>{t('keys.loaded', { count: data.keys.length })}</span>
                                        </div>
                                        <div className={k.distribution} aria-hidden>
                                            {counts.map(([type, count]) => (
                                                <span key={type} style={{flex:count, background:TYPE_COLOR[type].solid}} />
                                            ))}
                                        </div>
                                        <div className={k.legend}>
                                            {counts.map(([type, count]) => (
                                                <button type="button" key={type} aria-pressed={type === keyType}
                                                    onClick={() => setKeyType(type === keyType ? '' : type)}>
                                                    <i style={{background:TYPE_COLOR[type].solid}} />
                                                    {TYPE_LABEL[type]} <b>{count}</b>
                                                </button>
                                            ))}
                                        </div>
                                    </>
                                )}
                                <p>{t('keys.noKeySelectedDesc')}</p>
                                {onOpenCreateKey && (
                                    <Button size="sm" icon={<Plus size={14} />} onClick={onOpenCreateKey}>
                                        {t('keys.addKey')}
                                    </Button>
                                )}
                            </div>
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
