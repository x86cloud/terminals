import ObjectSearch from '@/components/db/ObjectSearch'
import { DbContextBar, DbNotice } from '@/components/db/Workspace'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button, Inline, Tooltip, Input, type DropdownItem, toast } from '@/components/ui'
import dropdownStyles from '@/components/ui/Dropdown.module.less'
import { useTranslation } from 'react-i18next'
import { Database, Plus, Table, RotateCw, Trash2, Eraser, Code, X } from 'lucide-react'
import TabBar, { TabItem } from '@/components/common/TabBar'
import DbDataTab from '@/components/db/DataTab'
import DbSqlEditor from '@/components/db/SqlEditor'
import { createSqliteAdapter, createSqliteSqlAdapter } from '@/components/db/adapters'
import { DbAdapter, DbSqlEditorAdapter } from '@/components/db/types'
import { useDbWorkspaceTabs } from '@/components/db/hooks/useDbWorkspaceTabs'
import { API } from '@/api'
import { errorMessage, copyText } from '@/utils'
import { SqliteSessionInfo, SqliteTableInfo } from '@/types'
import { ConfirmModal, ConfirmState } from '@/components/Modal'
import { CreateTableModal } from '@/components/db/CreateTableModal'
import { protectDrafts } from '@/components/db/DataTab/drafts'
import sq from './SqliteClient.module.less'

interface Props {
    session: SqliteSessionInfo
    active?: boolean
    onClose: () => void
}

interface SqliteTabItem {
    key: string
    label: string
    type: 'data' | 'sql'
    table?: string
    sqlText?: string
    closable?: boolean
    refreshSeq?: number
}

const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }

function quoteIdent(s: string): string {
    return `"${s.replace(/"/g, '""')}"`
}

export default function SqliteClient({ session, active = true, onClose }: Props) {
    const { t } = useTranslation(['db', 'common'])
    const ctxMenuRef = useRef<HTMLDivElement | null>(null)
    const [tables, setTables] = useState<SqliteTableInfo[]>([])
    const [busy, setBusy] = useState(false)
    const [tableError, setTableError] = useState('')
    const [info, setInfo] = useState<{ path: string; size: number | null }>({
        path: session.path,
        size: null,
    })
    const [confirmState, setConfirmState] = useState<ConfirmState>(emptyConfirm)

    const [createModalOpen, setCreateModalOpen] = useState(false)
    const [createTableName, setCreateTableName] = useState('')
    const [createColDefs, setCreateColDefs] = useState('')
    const [createBusy, setCreateBusy] = useState(false)
    const [createMsg, setCreateMsg] = useState('')
    const createTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const [ctxMenu, setCtxMenu] = useState<{ open: boolean; x: number; y: number; tbl: SqliteTableInfo } | null>(null)

    const scope = 'sqlite:' + session.id
    const {
        tabs,
        activeTabKey,
        setActiveTabKey,
        openOrActivateTab,
        forceCloseTabs,
        refreshTabs,
        handleCloseTab,
        handleCloseAllTabs,
        handleCloseLeftTabs,
        handleCloseRightTabs,
    } = useDbWorkspaceTabs<SqliteTabItem>(
        scope,
        [{ key: 'sql_main', label: t('sqlite.sqlEditor'), type: 'sql', closable: false }],
        'sql_main'
    )

    const id = session.id
    const dbTitle = session.title || 'sqlite'

    const tableAdapterCacheRef = useRef<Map<string, DbAdapter>>(new Map())
    const sqlAdapterCacheRef = useRef<DbSqlEditorAdapter | null>(null)

    useEffect(() => {
        sqlAdapterCacheRef.current = null
        tableAdapterCacheRef.current.clear()
    }, [id, dbTitle])

    useEffect(() => {
        if (!ctxMenu?.open) return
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
    }, [ctxMenu?.open])

    useEffect(() => {
        return () => {
            if (createTimerRef.current) clearTimeout(createTimerRef.current)
        }
    }, [])

    const getTableAdapter = useCallback(
        (tableName: string) => {
            const cacheKey = `${id}::${tableName}`
            let adapter = tableAdapterCacheRef.current.get(cacheKey)
            if (!adapter) {
                adapter = createSqliteAdapter(id, tableName, dbTitle)
                tableAdapterCacheRef.current.set(cacheKey, adapter)
            }
            return adapter
        },
        [id, dbTitle]
    )

    const getSqlAdapter = useCallback(() => {
        if (!sqlAdapterCacheRef.current) {
            sqlAdapterCacheRef.current = createSqliteSqlAdapter(id, dbTitle)
        }
        return sqlAdapterCacheRef.current
    }, [id, dbTitle])

    const loadTables = useCallback(async () => {
        setBusy(true)
        try {
            const list = await API.sqliteTables(id)
            setTables(list)
            setTableError('')
        } catch (e) {
            setTableError(errorMessage(e))
            toast.error(t('sqlite.loadTableFailed', { error: errorMessage(e) }))
        } finally {
            setBusy(false)
        }
    }, [id, t])

    const loadInfo = useCallback(async () => {
        try {
            const i = await API.sqliteInfo(id)
            if (i) setInfo({ path: i.path, size: i.size ?? null })
        } catch {
            setInfo(prev => ({ ...prev, size: null }))
        }
    }, [id])

    useEffect(() => {
        void loadTables()
        void loadInfo()
    }, [loadTables, loadInfo])

    const copyPath = () => {
        if (!info.path) {
            toast.warning(t('sqlite.noFilePath'))
            return
        }
        void copyText(info.path).then((ok) => {
            if (ok) toast.success(t('sqlite.filePathCopied'))
        })
    }

    const openTableTab = useCallback(
        (tableName: string) => {
            openOrActivateTab({
                key: `tbl_${tableName}`,
                label: tableName,
                type: 'data',
                table: tableName,
                closable: true,
            })
        },
        [openOrActivateTab]
    )

    // F-17: When initialSql is provided, open a new SQL tab with that initialSql
    const openSqlEditor = useCallback(
        (initialSql?: string) => {
            if (!initialSql) {
                const existing = tabs.find((tItem) => tItem.type === 'sql')
                if (existing) {
                    setActiveTabKey(existing.key)
                    return
                }
            }
            const sqlCount = tabs.filter((tItem) => tItem.type === 'sql').length + 1
            openOrActivateTab({
                key: `sql_${Date.now()}_${sqlCount}`,
                label: `${t('sqlite.sqlEditor')} #${sqlCount}`,
                type: 'sql',
                sqlText: initialSql,
                closable: true,
            })
        },
        [tabs, openOrActivateTab, setActiveTabKey, t]
    )

    const tabItems: TabItem[] = useMemo(() => {
        return tabs.map((tItem) => ({
            key: tItem.key,
            label: tItem.type === 'sql' && (tItem.label === 'SQL 编辑器' || tItem.label === 'SQL Editor') ? t('sqlite.sqlEditor') : tItem.label,
            icon: tItem.type === 'sql' ? <Code size={12} /> : <Table size={12} />,
            closable: tItem.closable !== false && tabs.length > 1,
        }))
    }, [tabs, t])

    const handleOpenCreateModal = () => {
        setCreateTableName('')
        setCreateColDefs('"id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT')
        setCreateMsg('')
        setCreateModalOpen(true)
    }

    const handleConfirmCreateTable = async (tName: string, cols: string) => {
        if (!tName.trim() || !cols.trim()) {
            setCreateMsg(t('sqlite.createReq'))
            return
        }
        setCreateBusy(true)
        setCreateMsg('')
        try {
            const sql = `CREATE TABLE ${quoteIdent(tName.trim())} (${cols.trim()})`
            await API.sqliteRun(id, sql)
            setCreateMsg(t('sqlite.createSuccess', { name: tName.trim() }))
            await loadTables()
            openTableTab(tName.trim())
            if (createTimerRef.current) clearTimeout(createTimerRef.current)
            createTimerRef.current = setTimeout(() => {
                setCreateModalOpen(false)
                setCreateBusy(false)
            }, 700)
        } catch (e) {
            setCreateMsg(t('sqlite.createFail', { error: errorMessage(e) }))
            setCreateBusy(false)
        }
    }

    const handleDropTable = useCallback(
        (table: SqliteTableInfo) => {
            const typeStr = table.type === 'view' ? t('sqlite.view') : t('sqlite.table')
            setConfirmState({
                open: true,
                title: t('sqlite.dropTitle', { type: typeStr }),
                danger: true,
                message: t('sqlite.dropConfirm', { type: typeStr, name: table.name }),
                onConfirm: async () => {
                    setConfirmState(emptyConfirm)
                    const tabKey = `tbl_${table.name}`
                    if (!(await protectDrafts(scope, [tabKey]))) return
                    try {
                        const sql = table.type === 'view' ? `DROP VIEW ${quoteIdent(table.name)}` : `DROP TABLE ${quoteIdent(table.name)}`
                        await API.sqliteRun(id, sql)
                        toast.success(t('sqlite.dropSuccess', { name: table.name }))
                        forceCloseTabs([tabKey])
                        await loadTables()
                    } catch (e) {
                        toast.error(t('sqlite.dropFail', { error: errorMessage(e) }))
                    }
                },
            })
        },
        [scope, id, t, forceCloseTabs, loadTables]
    )

    const handleTruncateTable = useCallback(
        (table: SqliteTableInfo) => {
            setConfirmState({
                open: true,
                title: t('sqlite.truncateTitle'),
                danger: true,
                message: t('sqlite.truncateConfirm', { name: table.name }),
                onConfirm: async () => {
                    setConfirmState(emptyConfirm)
                    try {
                        await API.sqliteRun(id, `DELETE FROM ${quoteIdent(table.name)}`)
                        toast.success(t('sqlite.truncateSuccess', { name: table.name }))
                        await loadTables()
                        refreshTabs([`tbl_${table.name}`])
                    } catch (e) {
                        toast.error(t('sqlite.truncateFail', { error: errorMessage(e) }))
                    }
                },
            })
        },
        [id, t, loadTables, refreshTabs]
    )

    const fmtSize = (n: number) => {
        if (!n) return '0 B'
        const units = ['B', 'KB', 'MB', 'GB']
        let i = 0
        let v = n
        while (v >= 1024 && i < units.length - 1) {
            v /= 1024
            i++
        }
        return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`
    }

    const activeTableName = useMemo(() => {
        const curr = tabs.find((tItem) => tItem.key === activeTabKey)
        return curr?.type === 'data' ? curr.table : null
    }, [tabs, activeTabKey])

    const ctxMenuItems: DropdownItem[] = useMemo(() => {
        if (!ctxMenu) return []
        const tbl = ctxMenu.tbl
        return [
            { key: 'open', label: t('sqlite.openTable'), icon: <Table size={12} />, onClick: () => openTableTab(tbl.name) },
            {
                key: 'new_query',
                label: t('sqlite.openSqlEditor'),
                icon: <Code size={12} />,
                onClick: () => openSqlEditor(`SELECT * FROM ${quoteIdent(tbl.name)} LIMIT 50;`),
            },
            { key: 'div-1', divider: true },
            {
                key: 'truncate',
                label: t('sqlite.truncate'),
                icon: <Eraser size={12} />,
                danger: true,
                disabled: tbl.type === 'view',
                onClick: () => handleTruncateTable(tbl),
            },
            {
                key: 'drop',
                label: t('sqlite.drop', { type: tbl.type === 'view' ? t('sqlite.view') : t('sqlite.table') }),
                icon: <Trash2 size={12} />,
                danger: true,
                onClick: () => handleDropTable(tbl),
            },
        ]
    }, [ctxMenu, t, openTableTab, openSqlEditor, handleTruncateTable, handleDropTable])

    return (
        <div className={sq.sqlitePane}>
            <ConfirmModal state={confirmState} onCancel={() => setConfirmState(emptyConfirm)} />

            <CreateTableModal
                open={createModalOpen}
                dialect="sqlite"
                busy={createBusy}
                errorMsg={createMsg}
                onClose={() => !createBusy && setCreateModalOpen(false)}
                onConfirm={handleConfirmCreateTable}
            />

            <aside className={sq.sqliteSide}>
                <div className={sq.sqliteHead}>
                    <Tooltip content={info.path || t('workspace.unknown')}>
                        <div className={sq.sqliteTitleWrap} onClick={copyPath}>
                            <Database size={15} style={{ color: '#faad14', flexShrink: 0 }} />
                            <span className={sq.sqliteTitle}>{session.title || 'SQLite'}</span>
                        </div>
                    </Tooltip>
                    <Inline gap={2} style={{ marginLeft: 'auto' }}>
                        <Tooltip content={t('sqlite.newTable')}>
                            <Button size="sm" variant="ghost" icon={<Plus size={12} />} onClick={handleOpenCreateModal} />
                        </Tooltip>
                        <Tooltip content={t('sqlite.sqlEditor')}>
                            <Button size="sm" variant="ghost" icon={<Code size={12} />} onClick={() => openSqlEditor()} />
                        </Tooltip>
                        <Tooltip content={t('sqlite.reload')}>
                            <Button
                                size="sm"
                                variant="ghost"
                                icon={<RotateCw size={12} />}
                                loading={busy}
                                onClick={() => {
                                    void loadTables()
                                    void loadInfo()
                                }}
                            />
                        </Tooltip>
                        {onClose && (
                            <Tooltip content={t('sqlite.closeSession')}>
                                <Button size="sm" variant="ghost" icon={<X size={12} />} onClick={onClose} />
                            </Tooltip>
                        )}
                    </Inline>
                </div>

                <div className={sq.sqliteStatus}>
                    <span>{t('workspace.file')}<b>{info.size == null ? t('workspace.unknown') : fmtSize(info.size)}</b></span>
                    {['table', 'view'].map(kind => <span key={kind}>{t('sqlite.' + kind)}
                        <b>{busy || tableError ? '—' : tables.filter(item => item.type === kind).length}</b>
                    </span>)}
                </div>
                {(busy || tableError) && <DbNotice loading={busy} error={tableError} />}

                <ObjectSearch engine="sqlite" serverId={id} current={dbTitle} local={tables} open={hit => openTableTab(hit.name)}>
                <div className={sq.sqliteTables}>
                    {tables.map((tbl) => {
                        const isRowActive = activeTableName === tbl.name
                        return (
                            <div
                                key={tbl.name}
                                className={`${sq.sqliteTableRow} ${isRowActive ? sq.active : ''}`}
                                onClick={() => openTableTab(tbl.name)}
                                onContextMenu={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    setCtxMenu({ open: true, x: e.clientX, y: e.clientY, tbl })
                                }}
                                title={`${tbl.name} (${tbl.type === 'view' ? t('sqlite.view') : t('sqlite.table')})`}
                            >
                                <Table size={13} className={sq.tableIcon} />
                                <span className={sq.tableName}>{tbl.name}</span>
                                {tbl.type === 'view' && <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>VIEW</span>}
                            </div>
                        )
                    })}
                    {!busy && !tableError && !tables.length && <DbNotice>{t('sqlite.noTables')}</DbNotice>}
                </div>
                </ObjectSearch>
            </aside>

            <main className={sq.sqliteMain}>
                <div className={sq.tabBarWrap}>
                    <TabBar
                        items={tabItems}
                        activeKey={activeTabKey}
                        onChange={setActiveTabKey}
                        onClose={handleCloseTab}
                        onCloseAll={handleCloseAllTabs}
                        onCloseLeft={handleCloseLeftTabs}
                        onCloseRight={handleCloseRightTabs}
                        size="small"
                    />
                </div>

                <div className={sq.tabContent}>
                    {tabs.map((tItem) => {
                        const isVisible = tItem.key === activeTabKey
                        const tabActive = active && isVisible
                        return (
                            <div
                                key={tItem.key}
                                style={{
                                    display: isVisible ? 'flex' : 'none',
                                    flexDirection: 'column',
                                    height: '100%',
                                    width: '100%',
                                }}
                            >
                                {tItem.type === 'data' && tItem.table && (
                                    <DbDataTab
                                        scope={scope}
                                        tabKey={tItem.key}
                                        adapter={getTableAdapter(tItem.table)}
                                        active={tabActive}
                                        refreshToken={tItem.refreshSeq}
                                        onClose={() => handleCloseTab(tItem.key)}
                                    />
                                )}
                                {tItem.type === 'sql' && (
                                    <DbSqlEditor adapter={getSqlAdapter()} initialSql={tItem.sqlText} />
                                )}
                            </div>
                        )
                    })}
                </div>
            <DbContextBar engine="SQLite" session={session} path={[info.path, activeTableName]} />
            </main>

            {ctxMenu?.open &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        ref={ctxMenuRef}
                        role="menu"
                        className={dropdownStyles.menu}
                        style={{
                            top: Math.min(ctxMenu.y, window.innerHeight - 200),
                            left: Math.min(ctxMenu.x, window.innerWidth - 200),
                        }}
                    >
                        {ctxMenuItems.map((item) =>
                            item.divider ? (
                                <div key={item.key} className={dropdownStyles.divider} />
                            ) : (
                                <button
                                    key={item.key}
                                    type="button"
                                    role="menuitem"
                                    disabled={item.disabled}
                                    className={`${dropdownStyles.item} ${item.danger ? dropdownStyles.danger : ''}`}
                                    onClick={() => {
                                        setCtxMenu(null)
                                        item.onClick?.()
                                    }}
                                >
                                    {item.icon && <span className={dropdownStyles.itemIcon}>{item.icon}</span>}
                                    <span>{item.label}</span>
                                </button>
                            ),
                        )}
                    </div>,
                    document.body,
                )}
        </div>
    )
}
