import ObjectSearch from '@/components/db/ObjectSearch'
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Button, Tooltip, Inline, type DropdownItem } from '@/components/ui'
import Tree from '@/components/common/Tree'
import {
    Database,
    Table as TableIcon,
    Plus,
    RotateCw,
    Play,
    Users,
    Network,
    Trash2,
    Download,
    Upload,
    Copy,
    Eraser,
    Layers,
    Eye,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ClientIcon from '@/components/ClientIcon'
import { MysqlTabItem } from './mysqlTypes'
import { TableStatusItem } from './useMysqlClientActions'
import { ObjModalKind } from './ObjModal'
import my from './MysqlClient.module.less'

interface MysqlSidebarTreeProps {
    serverId: string
    currentDb: string
    setCurrentDb: (db: string) => void
    onChange?: (id: string, database: string) => void
    databases: string[]
    tablesMap: Record<string, TableStatusItem[]>
    expandedKeys: string[]
    setExpandedKeys: React.Dispatch<React.SetStateAction<string[]>>
    loadingTree: boolean
    loadingDbs: Record<string, boolean>
    tabs: MysqlTabItem[]
    activeTabKey: string
    loadTables: (dbName: string) => Promise<void>
    initConnection: () => Promise<void>
    openTableTab: (dbName: string, table: string) => void
    openErTab: (dbName: string) => void
    openUsersTab: () => void
    openSqlTab: (dbName?: string) => void
    handleBackupDb: (dbName: string) => void
    handleDropDb: (dbName: string) => void
    handleTruncateTable: (dbName: string, table: string) => void
    handleDropTable: (dbName: string, table: string, isView?: boolean) => void
    setObjName: (v: string) => void
    setObjExtra: (v: string) => void
    setObjModal: (v: ObjModalKind | null) => void
    setIoTable: (v: string) => void
    setIoModal: (v: 'export' | 'import' | null) => void
}

type TreeCtxMenu =
    | { open: boolean; x: number; y: number; kind: 'blank' }
    | { open: boolean; x: number; y: number; kind: 'db'; dbName: string }
    | { open: boolean; x: number; y: number; kind: 'table' | 'view'; dbName: string; tableName: string }

export default function MysqlSidebarTree({
    serverId,
    currentDb,
    setCurrentDb,
    onChange,
    databases,
    tablesMap,
    expandedKeys,
    setExpandedKeys,
    loadingTree,
    loadingDbs,
    tabs,
    activeTabKey,
    loadTables,
    initConnection,
    openTableTab,
    openErTab,
    openUsersTab,
    openSqlTab,
    handleBackupDb,
    handleDropDb,
    handleTruncateTable,
    handleDropTable,
    setObjName,
    setObjExtra,
    setObjModal,
    setIoTable,
    setIoModal,
}: MysqlSidebarTreeProps) {
    const { t } = useTranslation(['db', 'common'])
    const [ctxMenu, setCtxMenu] = useState<TreeCtxMenu | null>(null)

    const treeData = useMemo(() => {
        return databases.map((dbName) => {
            const rawTables = tablesMap[dbName] || []
            const tbls = rawTables.filter((item) => !item.isView)
            const views = rawTables.filter((item) => item.isView)
            const isLoadingDb = !!loadingDbs[dbName]

            const dbChildren: any[] = [
                {
                    key: `tbls_${dbName}`,
                    title: isLoadingDb ? t('db:mysql.tablesLoading') : t('db:mysql.tablesCount', { count: tbls.length }),
                    raw: { type: 'folder_tables', db: dbName },
                    isLeaf: false,
                    children: tbls.map((tbl) => ({
                        key: `table_${dbName}_${tbl.name}`,
                        title: tbl.name,
                        raw: { type: 'table', db: dbName, table: tbl },
                        isLeaf: true,
                    })),
                },
            ]

            if (views.length > 0) {
                dbChildren.push({
                    key: `views_${dbName}`,
                    title: isLoadingDb ? t('db:mysql.viewsLoading') : t('db:mysql.viewsCount', { count: views.length }),
                    raw: { type: 'folder_views', db: dbName },
                    isLeaf: false,
                    children: views.map((v) => ({
                        key: `view_${dbName}_${v.name}`,
                        title: v.name,
                        raw: { type: 'view', db: dbName, table: v },
                        isLeaf: true,
                    })),
                })
            }

            dbChildren.push({
                key: `er_node_${dbName}`,
                title: t('db:mysql.erDiagramTitle'),
                raw: { type: 'er_node', db: dbName },
                isLeaf: true,
            })

            return {
                key: `db_${dbName}`,
                title: dbName,
                raw: { type: 'db', dbName },
                isLeaf: false,
                children: dbChildren,
            }
        })
    }, [databases, tablesMap, loadingDbs, t])

    const selectedTreeKeys = useMemo(() => {
        const activeTab = tabs.find((item) => item.key === activeTabKey)
        if (!activeTab) return []
        if (activeTab.type === 'data' && activeTab.dbName && activeTab.table) {
            return [`table_${activeTab.dbName}_${activeTab.table}`, `view_${activeTab.dbName}_${activeTab.table}`]
        }
        if (activeTab.type === 'er' && activeTab.dbName) {
            return [`er_node_${activeTab.dbName}`]
        }
        return []
    }, [tabs, activeTabKey])

    const openMenu = useCallback((e: React.MouseEvent, menu: TreeCtxMenu) => {
        e.preventDefault()
        e.stopPropagation()
        setCtxMenu(menu)
    }, [])

    const menuRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!ctxMenu?.open) return
        const onDocDown = (e: MouseEvent) => {
            if (menuRef.current?.contains(e.target as Node)) return
            setCtxMenu(null)
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setCtxMenu(null)
        }
        document.addEventListener('mousedown', onDocDown)
        window.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDocDown)
            window.removeEventListener('keydown', onKey)
        }
    }, [ctxMenu])

    const contextMenuItems: DropdownItem[] = useMemo(() => {
        if (!ctxMenu) return []
        if (ctxMenu.kind === 'db') {
            const dbName = ctxMenu.dbName
            return [
                {
                    key: 'new-query',
                    icon: <Play size={14} />,
                    label: t('db:mysql.menu.newQuery', { defaultValue: '新建查询' }),
                    onClick: () => {
                        setCurrentDb(dbName)
                        openSqlTab(dbName)
                    },
                },
                {
                    key: 'new-table',
                    icon: <Plus size={14} />,
                    label: t('db:mysql.menu.newTable'),
                    onClick: () => {
                        setCurrentDb(dbName)
                        setObjName('')
                        setObjExtra('(\n  `id` INT AUTO_INCREMENT PRIMARY KEY,\n  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;')
                        setObjModal('createtable')
                    },
                },
                { key: 'er-diagram', icon: <Network size={14} />, label: t('db:mysql.menu.viewEr'), onClick: () => openErTab(dbName) },
                { key: 'backup', icon: <Copy size={14} />, label: t('db:mysql.menu.backupDb'), onClick: () => handleBackupDb(dbName) },
                { key: 'refresh', icon: <RotateCw size={14} />, label: t('db:mysql.menu.refreshMeta'), onClick: () => loadTables(dbName) },
                { key: 'div-db', divider: true },
                { key: 'drop-db', icon: <Trash2 size={14} />, danger: true, label: t('db:mysql.menu.dropDb'), onClick: () => handleDropDb(dbName) },
            ]
        }
        if (ctxMenu.kind === 'table' || ctxMenu.kind === 'view') {
            const { dbName, tableName, kind } = ctxMenu
            const isView = kind === 'view'
            return [
                { key: 'open-data', icon: <TableIcon size={14} />, label: t('db:mysql.menu.viewData'), onClick: () => openTableTab(dbName, tableName) },
                {
                    key: 'export',
                    icon: <Download size={14} />,
                    label: t('db:mysql.menu.exportData'),
                    onClick: () => {
                        setCurrentDb(dbName)
                        setIoTable(tableName)
                        setIoModal('export')
                    },
                },
                ...(!isView
                    ? [
                          {
                              key: 'import',
                              icon: <Upload size={14} />,
                              label: t('db:mysql.menu.importData'),
                              onClick: () => {
                                  setCurrentDb(dbName)
                                  setIoTable(tableName)
                                  setIoModal('import')
                              },
                          },
                          { key: 'div-tbl', divider: true },
                          { key: 'truncate', icon: <Eraser size={14} />, danger: true, label: t('db:mysql.menu.truncateTable'), onClick: () => handleTruncateTable(dbName, tableName) },
                      ]
                    : [{ key: 'div-view', divider: true }]),
                { key: 'drop-table', icon: <Trash2 size={14} />, danger: true, label: t('db:mysql.menu.dropTable'), onClick: () => handleDropTable(dbName, tableName, isView) },
            ]
        }
        return [
            {
                key: 'new-db',
                icon: <Plus size={14} />,
                label: t('db:mysql.menu.newDb'),
                onClick: () => {
                    setObjName('')
                    setObjModal('createdb')
                },
            },
            { key: 'users', icon: <Users size={14} />, label: t('db:mysql.menu.userMgmt'), onClick: openUsersTab },
            { key: 'refresh-all', icon: <RotateCw size={14} />, label: t('db:mysql.menu.refreshAll'), onClick: initConnection },
        ]
    }, [ctxMenu, t, setCurrentDb, openSqlTab, setObjName, setObjExtra, setObjModal, openErTab, handleBackupDb, loadTables, handleDropDb, openTableTab, setIoTable, setIoModal, handleTruncateTable, handleDropTable, openUsersTab, initConnection])

    return (
        <aside className={my.sideTree}>
            <div className={my.sideHead}>
                <span className={my.sideTitle}>
                    <ClientIcon kind="mysql" size={18} />
                    MySQL
                </span>
                <Inline gap={4}>
                    <Tooltip content={t('db:mysql.menu.newQuery', { defaultValue: '新建查询' })}>
                        <Button size="sm" variant="ghost" icon={<Play size={14} />} onClick={() => openSqlTab(currentDb)} />
                    </Tooltip>
                    <Tooltip content={t('db:mysql.menu.newDb')}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<Plus size={15} />}
                            onClick={() => {
                                setObjName('')
                                setObjModal('createdb')
                            }}
                        />
                    </Tooltip>
                    <Tooltip content={t('db:mysql.usersGrants')}>
                        <Button size="sm" variant="ghost" icon={<Users size={15} />} onClick={openUsersTab} />
                    </Tooltip>
                    <Tooltip content={t('db:mysql.menu.refreshMeta')}>
                        <Button size="sm" variant="ghost" icon={<RotateCw size={14} className={loadingTree ? my.spinning : ''} />} onClick={initConnection} />
                    </Tooltip>
                </Inline>
            </div>

            <ObjectSearch engine="mysql" serverId={serverId} current={currentDb}
                databases={databases}
                open={hit => openTableTab(hit.database, hit.name)}>
            <div className={my.treeWrap} onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: 'blank' })}>
                <Tree
                    expandedKeys={expandedKeys}
                    selectedKeys={selectedTreeKeys}
                    loadData={async (node: any) => {
                        const raw = node.raw
                        if (raw?.type === 'db' && !tablesMap[raw.dbName]) {
                            await loadTables(raw.dbName)
                        }
                    }}
                    onExpand={async (keys, info: any) => {
                        setExpandedKeys(keys as string[])
                        const raw = info.node?.raw
                        if (info.expanded && raw?.type === 'db' && !tablesMap[raw.dbName]) {
                            await loadTables(raw.dbName)
                        }
                    }}
                    onSelect={async (_, info: any) => {
                        const raw = info.node?.raw
                        if (!raw) return
                        const nodeKey = String(info.node.key)
                        if (raw.type === 'table' || raw.type === 'view') {
                            openTableTab(raw.db, raw.table.name)
                        } else if (raw.type === 'er_node') {
                            openErTab(raw.db)
                        } else if (raw.type === 'db') {
                            setCurrentDb(raw.dbName)
                            onChange?.(serverId, raw.dbName)
                            const willExpand = !expandedKeys.includes(nodeKey)
                            if (willExpand && !tablesMap[raw.dbName]) await loadTables(raw.dbName)
                            setExpandedKeys((prev) => (prev.includes(nodeKey) ? prev.filter((k) => k !== nodeKey) : [...prev, nodeKey]))
                        } else if (raw.type === 'folder_tables' || raw.type === 'folder_views') {
                            setExpandedKeys((prev) => (prev.includes(nodeKey) ? prev.filter((k) => k !== nodeKey) : [...prev, nodeKey]))
                        }
                    }}
                    treeData={treeData}
                    titleRender={(nodeData: any) => {
                        const raw = nodeData.raw
                        if (!raw) return <span>{nodeData.title}</span>

                        if (raw.type === 'db') {
                            return (
                                <div className={my.nodeTitleWrap} onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: 'db', dbName: raw.dbName })}>
                                    <span className={my.nodeMain}>
                                        <Database size={14} color="var(--accent)" />
                                        <span className={my.nodeText} style={{ fontWeight: 600 }}>{raw.dbName}</span>
                                    </span>
                                </div>
                            )
                        }
                        if (raw.type === 'folder_tables') {
                            return (
                                <div onContextMenu={(e) => e.stopPropagation()} className={my.nodeTitleWrap}>
                                    <span className={my.nodeMain}><Layers size={13} color="var(--text-dim)" /><span className={my.nodeText}>{nodeData.title}</span></span>
                                </div>
                            )
                        }
                        if (raw.type === 'folder_views') {
                            return (
                                <div onContextMenu={(e) => e.stopPropagation()} className={my.nodeTitleWrap}>
                                    <span className={my.nodeMain}><Eye size={13} color="var(--text-dim)" /><span className={my.nodeText}>{nodeData.title}</span></span>
                                </div>
                            )
                        }
                        if (raw.type === 'er_node') {
                            return (
                                <div onContextMenu={(e) => e.stopPropagation()} className={my.nodeTitleWrap}>
                                    <span className={my.nodeMain}><Network size={13} color="#722ed1" /><span className={my.nodeText}>{t('db:mysql.erDiagramTitle')}</span></span>
                                </div>
                            )
                        }
                        if (raw.type === 'table' || raw.type === 'view') {
                            return (
                                <div
                                    className={my.nodeTitleWrap}
                                    title={raw.table.name}
                                    onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: raw.type, dbName: raw.db, tableName: raw.table.name })}
                                >
                                    <span className={my.nodeMain}>
                                        {raw.type === 'view' ? <Eye size={13} color="#13c2c2" /> : <TableIcon size={13} color="var(--text-secondary)" />}
                                        <span className={my.nodeText}>{raw.table.name}</span>
                                    </span>
                                </div>
                            )
                        }
                        return <div onContextMenu={(e) => e.stopPropagation()} style={{ width: '100%', minWidth: 0, overflow: 'hidden' }}>{nodeData.title}</div>
                    }}
                />
            </div>

            </ObjectSearch>
            {ctxMenu?.open &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        ref={menuRef}
                        role="menu"
                        style={{
                            position: 'fixed',
                            left: Math.min(ctxMenu.x, window.innerWidth - 200),
                            top: Math.min(ctxMenu.y, window.innerHeight - 240),
                            zIndex: 1200,
                            minWidth: 160,
                            padding: 4,
                            borderRadius: 8,
                            background: 'var(--bg-1-solid, var(--bg-1))',
                            border: '1px solid var(--border)',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
                        }}
                    >
                        {contextMenuItems.map((item) =>
                            item.divider ? (
                                <div key={item.key} style={{ height: 1, margin: '4px 6px', background: 'var(--border)' }} />
                            ) : (
                                <button
                                    key={item.key}
                                    type="button"
                                    role="menuitem"
                                    disabled={item.disabled}
                                    onClick={() => {
                                        setCtxMenu(null)
                                        item.onClick?.()
                                    }}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 8,
                                        width: '100%',
                                        padding: '6px 10px',
                                        border: 'none',
                                        borderRadius: 6,
                                        background: 'transparent',
                                        color: item.danger ? 'var(--danger, #ef4444)' : 'var(--text)',
                                        fontSize: 12.5,
                                        textAlign: 'left',
                                        cursor: 'pointer',
                                    }}
                                >
                                    {item.icon}
                                    <span>{item.label}</span>
                                </button>
                            ),
                        )}
                    </div>,
                    document.body,
                )}
        </aside>
    )
}
