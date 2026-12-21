import ObjectSearch from '@/components/db/ObjectSearch'
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Button, Tooltip, Inline, type DropdownItem } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import Tree from '@/components/common/Tree'
import {
    Database,
    Folder,
    Table,
    Plus,
    RotateCw,
    Play,
    Users,
    Network,
    Code2,
    Trash2,
    Download,
    Upload,
    Eraser,
} from 'lucide-react'
import ClientIcon from '@/components/ClientIcon'
import { PgDatabase, PgSchema, PgTable, PostgresTabItem } from './postgresTypes'
import pg from './PostgresClient.module.less'

interface PostgresSidebarTreeProps {
    serverId: string
    sessionId: string
    currentDb: string
    setCurrentDb: (db: string) => void
    setCurrentSchema: (schema: string) => void
    onChange?: (id: string, database: string) => void
    databases: PgDatabase[]
    schemasMap: Record<string, PgSchema[]>
    tablesMap: Record<string, PgTable[]>
    expandedKeys: string[]
    setExpandedKeys: React.Dispatch<React.SetStateAction<string[]>>
    loadingTree: boolean
    loadingDbs: Record<string, boolean>
    loadingSchemas: Record<string, boolean>
    tabs: PostgresTabItem[]
    activeTabKey: string
    loadSchemas: (dbName: string) => Promise<void>
    loadTables: (dbName: string, schemaName: string) => Promise<void>
    initConnection: () => Promise<void>
    openTableTab: (dbName: string, schema: string, table: string) => void
    openErTab: (dbName: string, schema: string) => void
    openFunctionsTab: (dbName: string, schema: string) => void
    openRolesTab: () => void
    openSqlTab: (dbName?: string) => void
    handleDropDb: (dbName: string) => void
    handleDropSchema: (dbName: string, schema: string) => void
    handleDropTable: (dbName: string, schema: string, table: string) => void
    handleTruncateTable: (dbName: string, schema: string, table: string) => void
    setCreateDbOpen: (v: boolean) => void
    setCreateSchemaOpen: (v: boolean) => void
    setCreateTableOpen: (v: boolean) => void
    setExportModal: (v: { open: boolean; db: string; schema: string; table: string } | null) => void
    setImportModal: (v: { open: boolean; db: string; schema: string; table: string } | null) => void
}

type PgTreeCtxMenu =
    | { open: boolean; x: number; y: number; kind: 'blank' }
    | { open: boolean; x: number; y: number; kind: 'db'; dbName: string }
    | { open: boolean; x: number; y: number; kind: 'schema'; dbName: string; schema: string }
    | { open: boolean; x: number; y: number; kind: 'table'; dbName: string; schema: string; tableName: string }

export default function PostgresSidebarTree({
    serverId, sessionId,
    currentDb,
    setCurrentDb,
    setCurrentSchema,
    onChange,
    databases,
    schemasMap,
    tablesMap,
    expandedKeys,
    setExpandedKeys,
    loadingTree,
    loadingDbs,
    loadingSchemas,
    tabs,
    activeTabKey,
    loadSchemas,
    loadTables,
    initConnection,
    openTableTab,
    openErTab,
    openFunctionsTab,
    openRolesTab,
    openSqlTab,
    handleDropDb,
    handleDropSchema,
    handleDropTable,
    handleTruncateTable,
    setCreateDbOpen,
    setCreateSchemaOpen,
    setCreateTableOpen,
    setExportModal,
    setImportModal,
}: PostgresSidebarTreeProps) {
    const { t } = useTranslation(['db', 'common'])
    const [ctxMenu, setCtxMenu] = useState<PgTreeCtxMenu | null>(null)
    const ctxMenuRef = useRef<HTMLDivElement | null>(null)

    useEffect(() => {
        if (!ctxMenu) return
        const onDocDown = (e: MouseEvent) => {
            if (ctxMenuRef.current?.contains(e.target as Node)) return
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

    const treeData = useMemo(() => {
        return databases.map((db) => {
            const schemas = schemasMap[db.name] || []
            const schemaChildren = schemas.map((s) => {
                const tableListKey = `${db.name}:${s.name}`
                const rawTables = tablesMap[tableListKey] || []
                const isLoadingSchema = !!loadingSchemas[tableListKey]
                return {
                    key: `schema_${db.name}_${s.name}`,
                    title: isLoadingSchema ? `${s.name}${t('postgres.tree.loadingSuffix')}` : s.name,
                    raw: { type: 'schema', db: db.name, schema: s },
                    isLeaf: false,
                    children: rawTables.map((tbl) => ({
                        key: `table_${db.name}_${s.name}_${tbl.name}`,
                        title: tbl.name,
                        raw: { type: 'table', db: db.name, schema: s.name, table: tbl },
                        isLeaf: true,
                    })),
                }
            })
            return {
                key: `db_${db.name}`,
                title: loadingDbs[db.name] ? `${db.name}${t('postgres.tree.loadingSuffix')}` : db.name,
                raw: { type: 'db', db },
                isLeaf: false,
                children: schemaChildren,
            }
        })
    }, [databases, schemasMap, tablesMap, loadingDbs, loadingSchemas, t])

    const selectedTreeKeys = useMemo(() => {
        const activeTab = tabs.find((tItem) => tItem.key === activeTabKey)
        if (!activeTab) return []
        if (activeTab.type === 'data' && activeTab.dbName && activeTab.schema && activeTab.table) {
            return [`table_${activeTab.dbName}_${activeTab.schema}_${activeTab.table}`]
        }
        if ((activeTab.type === 'er' || activeTab.type === 'functions') && activeTab.dbName && activeTab.schema) {
            return [`schema_${activeTab.dbName}_${activeTab.schema}`]
        }
        return []
    }, [tabs, activeTabKey])

    const openMenu = useCallback((e: React.MouseEvent, menu: PgTreeCtxMenu) => {
        e.preventDefault()
        e.stopPropagation()
        setCtxMenu(menu)
    }, [])

    const contextMenuItems: DropdownItem[] = useMemo(() => {
        if (!ctxMenu) return []
        if (ctxMenu.kind === 'db') {
            const dbName = ctxMenu.dbName
            return [
                {
                    key: 'new-query',
                    icon: <Play size={14} />,
                    label: t('postgres.menu.newQuery', { defaultValue: '新建查询' }),
                    onClick: () => {
                        setCurrentDb(dbName)
                        onChange?.(sessionId, dbName)
                        openSqlTab(dbName)
                    },
                },
                {
                    key: 'new-schema',
                    icon: <Plus size={14} />,
                    label: t('postgres.menu.newSchema'),
                    onClick: () => {
                        setCurrentDb(dbName)
                        setCreateSchemaOpen(true)
                    },
                },
                { key: 'refresh', icon: <RotateCw size={14} />, label: t('postgres.menu.refreshMeta'), onClick: () => loadSchemas(dbName) },
                { key: 'div-db', divider: true },
                { key: 'drop-db', icon: <Trash2 size={14} />, danger: true, label: t('postgres.menu.dropDb'), onClick: () => handleDropDb(dbName) },
            ]
        }
        if (ctxMenu.kind === 'schema') {
            const { dbName, schema } = ctxMenu
            return [
                {
                    key: 'new-table',
                    icon: <Plus size={14} />,
                    label: t('postgres.menu.newTable'),
                    onClick: () => {
                        setCurrentDb(dbName)
                        setCurrentSchema(schema)
                        setCreateTableOpen(true)
                    },
                },
                { key: 'er-diagram', icon: <Network size={14} />, label: t('postgres.menu.erDiagram'), onClick: () => openErTab(dbName, schema) },
                { key: 'functions', icon: <Code2 size={14} />, label: t('postgres.menu.funcs'), onClick: () => openFunctionsTab(dbName, schema) },
                { key: 'refresh', icon: <RotateCw size={14} />, label: t('postgres.menu.refreshTables'), onClick: () => loadTables(dbName, schema) },
                { key: 'div-schema', divider: true },
                { key: 'drop-schema', icon: <Trash2 size={14} />, danger: true, label: t('postgres.menu.dropSchema'), onClick: () => handleDropSchema(dbName, schema) },
            ]
        }
        if (ctxMenu.kind === 'table') {
            const { dbName, schema, tableName } = ctxMenu
            return [
                { key: 'open-data', icon: <Table size={14} />, label: t('postgres.menu.openData'), onClick: () => openTableTab(dbName, schema, tableName) },
                {
                    key: 'export',
                    icon: <Download size={14} />,
                    label: t('postgres.menu.exportData'),
                    onClick: () => setExportModal({ open: true, db: dbName, schema, table: tableName }),
                },
                {
                    key: 'import',
                    icon: <Upload size={14} />,
                    label: t('postgres.menu.importData'),
                    onClick: () => setImportModal({ open: true, db: dbName, schema, table: tableName }),
                },
                { key: 'div-table', divider: true },
                { key: 'truncate', icon: <Eraser size={14} />, danger: true, label: t('postgres.menu.truncateTable'), onClick: () => handleTruncateTable(dbName, schema, tableName) },
                { key: 'drop-table', icon: <Trash2 size={14} />, danger: true, label: t('postgres.menu.dropTable'), onClick: () => handleDropTable(dbName, schema, tableName) },
            ]
        }
        return [
            { key: 'new-db', icon: <Plus size={14} />, label: t('postgres.menu.newDb'), onClick: () => setCreateDbOpen(true) },
            { key: 'roles', icon: <Users size={14} />, label: t('postgres.menu.rolesAndPrivs'), onClick: openRolesTab },
            { key: 'refresh-all', icon: <RotateCw size={14} />, label: t('postgres.menu.refreshAll'), onClick: initConnection },
        ]
    }, [ctxMenu, t, sessionId, onChange, setCurrentDb, setCurrentSchema, openSqlTab, setCreateSchemaOpen, loadSchemas, handleDropDb, setCreateTableOpen, openErTab, openFunctionsTab, loadTables, handleDropSchema, openTableTab, setExportModal, setImportModal, handleTruncateTable, handleDropTable, setCreateDbOpen, openRolesTab, initConnection])

    return (
        <aside className={pg.sideTree}>
            <div className={pg.sideHead}>
                <span className={pg.sideTitle}>
                    <ClientIcon kind="postgres" size={18} />
                    PostgreSQL
                </span>
                <Inline gap={4}>
                    <Tooltip content={t('postgres.menu.newQuery', { defaultValue: '新建查询' })}>
                        <Button size="sm" variant="ghost" icon={<Play size={14} />} onClick={() => openSqlTab(currentDb)} />
                    </Tooltip>
                    <Tooltip content={t('postgres.menu.newDb')}>
                        <Button size="sm" variant="ghost" icon={<Plus size={15} />} onClick={() => setCreateDbOpen(true)} />
                    </Tooltip>
                    <Tooltip content={t('postgres.menu.rolesAndPrivs')}>
                        <Button size="sm" variant="ghost" icon={<Users size={15} />} onClick={openRolesTab} />
                    </Tooltip>
                    <Tooltip content={t('postgres.menu.refreshAll')}>
                        <Button size="sm" variant="ghost" icon={<RotateCw size={14} />} loading={loadingTree} onClick={initConnection} />
                    </Tooltip>
                </Inline>
            </div>

            <ObjectSearch engine="postgres" serverId={serverId} current={currentDb}
                databases={databases.map(db => db.name)}
                open={hit => openTableTab(hit.database, hit.schema, hit.name)}>
            <div className={pg.treeWrap} onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: 'blank' })}>
                <Tree
                    treeData={treeData}
                    expandedKeys={expandedKeys}
                    selectedKeys={selectedTreeKeys}
                    loadData={async (node: any) => {
                        const raw = node.raw
                        if (!raw) return
                        if (raw.type === 'db' && !schemasMap[raw.db.name]) await loadSchemas(raw.db.name)
                        else if (raw.type === 'schema' && !tablesMap[`${raw.db}:${raw.schema.name}`]) await loadTables(raw.db, raw.schema.name)
                    }}
                    onExpand={async (keys, info: any) => {
                        setExpandedKeys(keys as string[])
                        const raw = info.node?.raw
                        if (info.expanded && raw) {
                            if (raw.type === 'db' && !schemasMap[raw.db.name]) await loadSchemas(raw.db.name)
                            else if (raw.type === 'schema' && !tablesMap[`${raw.db}:${raw.schema.name}`]) await loadTables(raw.db, raw.schema.name)
                        }
                    }}
                    onSelect={async (_, info: any) => {
                        const raw = info.node?.raw
                        if (!raw) return
                        const nodeKey = String(info.node.key)
                        if (raw.type === 'db') {
                            setCurrentDb(raw.db.name)
                            onChange?.(sessionId, raw.db.name)
                            const willExpand = !expandedKeys.includes(nodeKey)
                            if (willExpand && !schemasMap[raw.db.name]) await loadSchemas(raw.db.name)
                            setExpandedKeys((prev) => (prev.includes(nodeKey) ? prev.filter((k) => k !== nodeKey) : [...prev, nodeKey]))
                        } else if (raw.type === 'schema') {
                            setCurrentDb(raw.db)
                            setCurrentSchema(raw.schema.name)
                            onChange?.(sessionId, raw.db)
                            const willExpand = !expandedKeys.includes(nodeKey)
                            if (willExpand && !tablesMap[`${raw.db}:${raw.schema.name}`]) await loadTables(raw.db, raw.schema.name)
                            setExpandedKeys((prev) => (prev.includes(nodeKey) ? prev.filter((k) => k !== nodeKey) : [...prev, nodeKey]))
                        } else if (raw.type === 'table') {
                            openTableTab(raw.db, raw.schema, raw.table.name)
                        }
                    }}
                    titleRender={(nodeData: any) => {
                        const raw = nodeData.raw
                        if (!raw) return <span>{nodeData.title}</span>

                        if (raw.type === 'db') {
                            return (
                                <div className={pg.nodeTitleWrap} onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: 'db', dbName: raw.db.name })}>
                                    <div className={pg.nodeMain}>
                                        <Database size={14} style={{ color: '#336791', flexShrink: 0 }} />
                                        <strong className={pg.nodeText}>{raw.db.name}</strong>
                                    </div>
                                </div>
                            )
                        }
                        if (raw.type === 'schema') {
                            return (
                                <div className={pg.nodeTitleWrap} onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: 'schema', dbName: raw.db, schema: raw.schema.name })}>
                                    <div className={pg.nodeMain}>
                                        <Folder size={14} style={{ color: '#faad14', flexShrink: 0 }} />
                                        <span className={pg.nodeText}>{raw.schema.name}</span>
                                    </div>
                                </div>
                            )
                        }
                        if (raw.type === 'table') {
                            return (
                                <div
                                    className={pg.nodeTitleWrap}
                                    title={raw.table.name}
                                    onContextMenu={(e) => openMenu(e, { open: true, x: e.clientX, y: e.clientY, kind: 'table', dbName: raw.db, schema: raw.schema, tableName: raw.table.name })}
                                >
                                    <div className={pg.nodeMain}>
                                        <Table size={13} style={{ color: '#52c41a', flexShrink: 0 }} />
                                        <span className={pg.nodeText}>{raw.table.name}</span>
                                    </div>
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
                        ref={ctxMenuRef}
                        role="menu"
                        style={{
                            position: 'fixed',
                            left: ctxMenu.x,
                            top: ctxMenu.y,
                            zIndex: 1200,
                            minWidth: 160,
                            padding: 4,
                            borderRadius: 8,
                            background: 'var(--bg-surface)',
                            border: '1px solid var(--border-color)',
                            boxShadow: '0 6px 20px rgba(0, 0, 0, 0.25)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 2,
                        }}
                    >
                        {contextMenuItems.map((item) =>
                            item.divider ? (
                                <div key={item.key} style={{ height: 1, background: 'var(--border-color)', margin: '3px 4px' }} />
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
                                        color: item.danger ? 'var(--danger, #ff4d4f)' : 'var(--text-primary)',
                                        fontSize: 12.5,
                                        textAlign: 'left',
                                        cursor: item.disabled ? 'not-allowed' : 'pointer',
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
