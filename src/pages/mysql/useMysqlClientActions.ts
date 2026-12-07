import { useState, useCallback, useRef } from 'react'
import { toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { createMysqlAdapter, createMysqlSqlAdapter } from '@/components/db/adapters'
import { DbAdapter, DbSqlEditorAdapter } from '@/components/db/types'
import { ConfirmState } from '@/components/Modal'
import { ObjModalKind } from './ObjModal'
import { ExportOptions, ImportOptions } from './IoModal'
import { Schema } from './mysqlTypes'

export interface TableStatusItem {
    name: string
    rows: number
    dataSize: string
    isView: boolean
}

const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }

export function useMysqlClientActions({
    serverId,
    defaultDatabase,
    currentDb,
    setCurrentDb,
    handleCloseTab,
}: {
    serverId: string
    defaultDatabase?: string
    currentDb: string
    setCurrentDb: (db: string) => void
    handleCloseTab: (key: string) => void
}) {
    const { t } = useTranslation(['db', 'common'])

    const [databases, setDatabases] = useState<string[]>([])
    const [tablesMap, setTablesMap] = useState<Record<string, TableStatusItem[]>>({})
    const [expandedKeys, setExpandedKeys] = useState<string[]>([])
    const [loadingTree, setLoadingTree] = useState(false)
    const [loadingDbs, setLoadingDbs] = useState<Record<string, boolean>>({})
    const [isReady, setIsReady] = useState(false)

    const [status, setStatus] = useState<Record<string, any>>({})
    const [variables, setVariables] = useState<Record<string, any>>({})
    const [processList, setProcessList] = useState<Record<string, any>[]>([])
    const [slowLog, setSlowLog] = useState<Record<string, any>[]>([])
    const [statusBusy, setStatusBusy] = useState(false)

    const [users, setUsers] = useState<Record<string, any>[]>([])
    const [selUser, setSelUser] = useState<{ user: string; host: string } | null>(null)
    const [grants, setGrants] = useState('')
    const grantsReqIdRef = useRef(0)

    const [objModal, setObjModal] = useState<ObjModalKind | null>(null)
    const [objName, setObjName] = useState('')
    const [objExtra, setObjExtra] = useState('')
    const [objUnique, setObjUnique] = useState(false)
    const [objBusy, setObjBusy] = useState(false)
    const [objMsg, setObjMsg] = useState('')

    const [ioModal, setIoModal] = useState<null | 'export' | 'import'>(null)
    const [ioTable, setIoTable] = useState('')
    const [ioBusy, setIoBusy] = useState(false)
    const [ioMsg, setIoMsg] = useState('')
    const [confirm, setConfirm] = useState<ConfirmState>(emptyConfirm)

    const [schemaMap, setSchemaMap] = useState<Record<string, Schema>>({})
    const [erBusyMap, setErBusyMap] = useState<Record<string, boolean>>({})

    // R-09: Memoized adapter caches per tab key
    const tableAdapterCacheRef = useRef<Map<string, DbAdapter>>(new Map())
    const sqlAdapterCacheRef = useRef<Map<string, DbSqlEditorAdapter>>(new Map())

    const getTableAdapter = useCallback(
        (dbName: string, table: string) => {
            const cacheKey = `${serverId}::${dbName}::${table}`
            let adapter = tableAdapterCacheRef.current.get(cacheKey)
            if (!adapter) {
                adapter = createMysqlAdapter(serverId, dbName, table)
                tableAdapterCacheRef.current.set(cacheKey, adapter)
            }
            return adapter
        },
        [serverId]
    )

    const getSqlAdapter = useCallback(
        (dbName: string) => {
            const targetDb = dbName || currentDb || 'mysql'
            const cacheKey = `${serverId}::${targetDb}`
            let adapter = sqlAdapterCacheRef.current.get(cacheKey)
            if (!adapter) {
                adapter = createMysqlSqlAdapter(serverId, targetDb)
                sqlAdapterCacheRef.current.set(cacheKey, adapter)
            }
            return adapter
        },
        [serverId, currentDb]
    )

    // F-15: Call mysqlTableStatus first (with fallback to mysqlTables) so Views are detected
    const loadTables = useCallback(
        async (dbName: string) => {
            if (!dbName) return
            setLoadingDbs((prev) => ({ ...prev, [dbName]: true }))
            try {
                let raw: any[] = []
                try {
                    raw = await API.mysqlTableStatus(serverId, dbName)
                } catch {
                    raw = await API.mysqlTables(serverId, dbName)
                }
                const list: TableStatusItem[] = (raw || []).map((item: any) => {
                    if (typeof item === 'string') {
                        return { name: item, rows: 0, dataSize: '-', isView: false }
                    }
                    return {
                        name: item.name || item.Name || '',
                        rows: item.rows || item.Rows || 0,
                        dataSize: item.dataSize || item.DataSize || '-',
                        isView: !!(item.isView || item.IsView),
                    }
                })
                setTablesMap((prev) => ({ ...prev, [dbName]: list }))
            } catch (e) {
                console.error(t('db:mysql.loadTablesFailed'), e)
            } finally {
                setLoadingDbs((prev) => ({ ...prev, [dbName]: false }))
            }
        },
        [serverId, t]
    )

    const refreshDatabasesOnly = useCallback(async () => {
        const dbs = await API.mysqlDatabases(serverId)
        setDatabases(dbs || [])
        setExpandedKeys((prev) => prev.filter((k) => dbs.some((d) => k.endsWith(`_${d}`))))
    }, [serverId])

    const initConnection = useCallback(async () => {
        setLoadingTree(true)
        setIsReady(false)
        try {
            await API.mysqlConnect(serverId)
            const dbs = await API.mysqlDatabases(serverId)
            setDatabases(dbs || [])
            if (defaultDatabase) {
                if (dbs && dbs.includes(defaultDatabase)) {
                    setCurrentDb(defaultDatabase)
                    await loadTables(defaultDatabase)
                    setExpandedKeys([`db_${defaultDatabase}`])
                } else {
                    toast.warning(t('db:mysql.dbNotFound', { db: defaultDatabase, defaultValue: `未找到指定的默认数据库: ${defaultDatabase}` }))
                    setCurrentDb('')
                    setExpandedKeys([])
                }
            } else {
                setCurrentDb('')
                setExpandedKeys([])
            }
            setIsReady(true)
        } catch (e: any) {
            toast.error(t('db:mysql.connectFailed', { error: e.message || e }))
        } finally {
            setLoadingTree(false)
        }
    }, [serverId, defaultDatabase, loadTables, setCurrentDb, t])

    const handleDropDb = useCallback(
        (dbName: string) => {
            setConfirm({
                open: true,
                title: t('db:mysql.deleteDbTitle'),
                danger: true,
                message: t('db:mysql.deleteDbConfirm', { name: dbName }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        await API.mysqlDropDatabase(serverId, dbName)
                        await refreshDatabasesOnly()
                    } catch (e: any) {
                        toast.error(t('db:mysql.deleteDbFailed', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, refreshDatabasesOnly, t]
    )

    const handleDropTable = useCallback(
        (dbName: string, table: string, isView = false) => {
            setConfirm({
                open: true,
                title: t('db:mysql.deleteTableTitle'),
                danger: true,
                message: t('db:mysql.deleteTableConfirm', { name: table }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        if (isView) {
                            await API.mysqlRun(serverId, dbName, `DROP VIEW \`${table.replace(/`/g, '``')}\``)
                        } else {
                            await API.mysqlDropTable(serverId, dbName, table)
                        }
                        await loadTables(dbName)
                        handleCloseTab(`tbl_${dbName}_${table}`)
                    } catch (e: any) {
                        toast.error(t('db:mysql.deleteTableFailed', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, loadTables, handleCloseTab, t]
    )

    const handleTruncateTable = useCallback(
        (dbName: string, table: string) => {
            setConfirm({
                open: true,
                title: t('db:mysql.truncateTableTitle'),
                danger: true,
                message: t('db:mysql.truncateTableConfirm', { name: table }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        await API.mysqlTruncateTable(serverId, dbName, table)
                        await loadTables(dbName)
                    } catch (e: any) {
                        toast.error(t('db:mysql.truncateTableFailed', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, loadTables, t]
    )

    const handleBackupDb = useCallback(
        async (dbName: string) => {
            const dismiss = toast.loading(t('db:mysql.backupRunning', { name: dbName }))
            try {
                const path = await API.mysqlBackupToFile(serverId, dbName)
                dismiss()
                if (path) toast.success(t('db:mysql.backupSuccess', { path }), 5000)
                else toast.info(t('db:mysql.backupCancelled'))
            } catch (e: any) {
                dismiss()
                toast.error(t('db:mysql.backupFailed', { error: e.message || e }))
            }
        },
        [serverId, t]
    )

    const doCreateTable = useCallback(
        async (tableName: string, defs: string, onCreatedTable: (db: string, tbl: string) => void) => {
            setObjBusy(true)
            setObjMsg('')
            try {
                await API.mysqlCreateTable(serverId, currentDb, tableName, defs)
                await loadTables(currentDb)
                onCreatedTable(currentDb, tableName)
                setObjModal(null)
            } catch (e: any) {
                setObjMsg(e.message || String(e))
            } finally {
                setObjBusy(false)
            }
        },
        [serverId, currentDb, loadTables]
    )

    const doObjAction = useCallback(
        async (onCreatedTable: (db: string, tbl: string) => void) => {
            if (!objModal) return
            setObjBusy(true)
            setObjMsg('')
            try {
                if (objModal === 'createdb') {
                    await API.mysqlCreateDatabase(serverId, objName, 'utf8mb4')
                    await refreshDatabasesOnly()
                } else if (objModal === 'createtable') {
                    await API.mysqlCreateTable(serverId, currentDb, objName, objExtra)
                    await loadTables(currentDb)
                    onCreatedTable(currentDb, objName)
                }
                setObjModal(null)
            } catch (e: any) {
                setObjMsg(e.message || String(e))
            } finally {
                setObjBusy(false)
            }
        },
        [objModal, serverId, objName, objExtra, currentDb, refreshDatabasesOnly, loadTables]
    )

    const doExport = useCallback(
        async (o: ExportOptions) => {
            setIoBusy(true)
            setIoMsg('')
            try {
                const path = await API.mysqlExportToFile(serverId, currentDb, o.mode, o.source, o.table, o.sqlText, o.limit)
                if (path) {
                    toast.success(t('db:mysql.exportSuccess', { path }))
                    setIoModal(null)
                }
            } catch (e: any) {
                setIoMsg(e.message || String(e))
            } finally {
                setIoBusy(false)
            }
        },
        [serverId, currentDb, t]
    )

    const doImport = useCallback(
        async (o: ImportOptions) => {
            setIoBusy(true)
            setIoMsg('')
            try {
                const res = await API.mysqlImportFromFile(serverId, currentDb, o.mode, o.table)
                toast.success(res || t('db:mysql.importSuccess'))
                setIoModal(null)
                if (currentDb) void loadTables(currentDb)
            } catch (e: any) {
                setIoMsg(e.message || String(e))
            } finally {
                setIoBusy(false)
            }
        },
        [serverId, currentDb, loadTables, t]
    )

    const loadStatus = useCallback(async () => {
        setStatusBusy(true)
        try {
            const [st, va, pl, sl] = await Promise.all([
                API.mysqlStatus(serverId).catch(() => ({})),
                API.mysqlVariables(serverId).catch(() => ({})),
                API.mysqlProcessList(serverId).catch(() => []),
                API.mysqlSlowLog(serverId, 50).catch(() => []),
            ])
            setStatus(st || {})
            setVariables(va || {})
            setProcessList(pl || [])
            setSlowLog(sl || [])
        } catch (e: any) {
            toast.error(t('db:mysql.getStatusFailed', { error: e.message || e }))
        } finally {
            setStatusBusy(false)
        }
    }, [serverId, t])

    const loadUsers = useCallback(async () => {
        try {
            const list = await API.mysqlUsers(serverId)
            setUsers(list || [])
        } catch (e: any) {
            console.error('加载 MySQL 用户失败:', e)
        }
    }, [serverId])

    // R-05: Request-ID guard on viewGrants
    const viewGrants = useCallback(
        async (user: string, host: string) => {
            const reqId = ++grantsReqIdRef.current
            if (!user) {
                setSelUser(null)
                setGrants('')
                return
            }
            setSelUser({ user, host })
            setGrants('')
            try {
                const gr = await API.mysqlGrants(serverId, user, host)
                if (reqId !== grantsReqIdRef.current) return
                setGrants(gr)
            } catch (e: any) {
                if (reqId !== grantsReqIdRef.current) return
                setGrants(t('db:mysql.queryGrantsFailed', { error: e.message || e }))
            }
        },
        [serverId, t]
    )

    return {
        databases, tablesMap, expandedKeys, setExpandedKeys, loadingTree, loadingDbs, isReady,
        status, variables, processList, slowLog, statusBusy,
        users, selUser, grants,
        objModal, setObjModal, objName, setObjName, objExtra, setObjExtra, objUnique, setObjUnique, objBusy, objMsg,
        ioModal, setIoModal, ioTable, setIoTable, ioBusy, ioMsg,
        confirm, setConfirm, emptyConfirm,
        schemaMap, setSchemaMap, erBusyMap, setErBusyMap,
        getTableAdapter, getSqlAdapter, loadTables, initConnection,
        handleDropDb, handleDropTable, handleTruncateTable, handleBackupDb,
        doObjAction, doCreateTable, doExport, doImport, loadStatus, loadUsers, viewGrants,
    }
}
