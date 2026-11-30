import { useState, useCallback, useRef } from 'react'
import { App } from 'antd'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { createPostgresAdapter, createPostgresSqlAdapter } from '@/components/db/adapters'
import { DbAdapter, DbSqlEditorAdapter } from '@/components/db/types'
import { ConfirmState } from '@/components/Modal'
import { PgDatabase, PgSchema, PgTable } from './postgresTypes'

const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }

export function usePostgresMetadata({
    serverId,
    defaultDatabase,
    setCurrentDb,
    handleCloseTab,
}: {
    serverId: string
    defaultDatabase?: string
    setCurrentDb: (db: string) => void
    handleCloseTab: (key: string) => void
}) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()

    const [databases, setDatabases] = useState<PgDatabase[]>([])
    const [schemasMap, setSchemasMap] = useState<Record<string, PgSchema[]>>({})
    const [tablesMap, setTablesMap] = useState<Record<string, PgTable[]>>({})
    const [expandedKeys, setExpandedKeys] = useState<string[]>([])
    const [loadingTree, setLoadingTree] = useState(false)
    const [loadingDbs, setLoadingDbs] = useState<Record<string, boolean>>({})
    const [loadingSchemas, setLoadingSchemas] = useState<Record<string, boolean>>({})
    const [confirm, setConfirm] = useState<ConfirmState>(emptyConfirm)

    const schemasReqIdRef = useRef<Record<string, number>>({})
    const tablesReqIdRef = useRef<Record<string, number>>({})
    const tableAdapterCacheRef = useRef<Map<string, DbAdapter>>(new Map())
    const sqlAdapterCacheRef = useRef<Map<string, DbSqlEditorAdapter>>(new Map())

    const getTableAdapter = useCallback(
        (dbName: string, schema: string, table: string) => {
            const cacheKey = `${serverId}::${dbName}::${schema}::${table}`
            let adapter = tableAdapterCacheRef.current.get(cacheKey)
            if (!adapter) {
                adapter = createPostgresAdapter(serverId, dbName, schema, table)
                tableAdapterCacheRef.current.set(cacheKey, adapter)
            }
            return adapter
        },
        [serverId]
    )

    const getSqlAdapter = useCallback(
        (dbName: string, schema: string) => {
            const cacheKey = `${serverId}::${dbName}::${schema}`
            let adapter = sqlAdapterCacheRef.current.get(cacheKey)
            if (!adapter) {
                adapter = createPostgresSqlAdapter(serverId, dbName, schema)
                sqlAdapterCacheRef.current.set(cacheKey, adapter)
            }
            return adapter
        },
        [serverId]
    )

    const loadTables = useCallback(
        async (dbName: string, schemaName: string) => {
            const key = `${dbName}:${schemaName}`
            const reqId = (tablesReqIdRef.current[key] = (tablesReqIdRef.current[key] || 0) + 1)
            setLoadingSchemas((prev) => ({ ...prev, [key]: true }))
            try {
                const list = await API.postgresTables(serverId, dbName, schemaName)
                if (reqId !== tablesReqIdRef.current[key]) return
                setTablesMap((prev) => ({ ...prev, [key]: list || [] }))
            } catch (e: any) {
                if (reqId !== tablesReqIdRef.current[key]) return
                console.error('Failed to load tables:', e)
            } finally {
                if (reqId === tablesReqIdRef.current[key]) {
                    setLoadingSchemas((prev) => ({ ...prev, [key]: false }))
                }
            }
        },
        [serverId]
    )

    const loadSchemas = useCallback(
        async (dbName: string) => {
            const reqId = (schemasReqIdRef.current[dbName] = (schemasReqIdRef.current[dbName] || 0) + 1)
            setLoadingDbs((prev) => ({ ...prev, [dbName]: true }))
            try {
                const list = await API.postgresSchemas(serverId, dbName)
                if (reqId !== schemasReqIdRef.current[dbName]) return
                setSchemasMap((prev) => ({ ...prev, [dbName]: list || [] }))
                await loadTables(dbName, 'public')
            } catch (e: any) {
                if (reqId !== schemasReqIdRef.current[dbName]) return
                console.error('Failed to load schemas:', e)
            } finally {
                if (reqId === schemasReqIdRef.current[dbName]) {
                    setLoadingDbs((prev) => ({ ...prev, [dbName]: false }))
                }
            }
        },
        [serverId, loadTables]
    )

    const refreshDatabasesOnly = useCallback(async () => {
        const dbs = await API.postgresDatabases(serverId)
        setDatabases(dbs || [])
        setExpandedKeys((prev) => prev.filter((k) => (dbs || []).some((d) => k.includes(`_${d.name}`))))
    }, [serverId])

    const initConnection = useCallback(async () => {
        setLoadingTree(true)
        try {
            await API.postgresConnect(serverId)
            const dbs = await API.postgresDatabases(serverId)
            setDatabases(dbs || [])
            if (defaultDatabase) {
                const found = dbs?.some((d) => d.name === defaultDatabase)
                if (found) {
                    setCurrentDb(defaultDatabase)
                    await loadSchemas(defaultDatabase)
                    setExpandedKeys([`db_${defaultDatabase}`, `schema_${defaultDatabase}_public`])
                } else {
                    message.warning(t('db:postgres.dbNotFound', { db: defaultDatabase, defaultValue: `未找到指定的默认数据库: ${defaultDatabase}` }))
                    setCurrentDb('')
                    setExpandedKeys([])
                }
            } else {
                setCurrentDb('')
                setExpandedKeys([])
            }
        } catch (e: any) {
            message.error(t('postgres.connectFailed', { error: e.message || e }))
        } finally {
            setLoadingTree(false)
        }
    }, [serverId, defaultDatabase, loadSchemas, setCurrentDb, t, message])

    // F-05: ConfirmModal for Drop DB / Drop Schema (CASCADE) / Drop Table (CASCADE) / Truncate Table
    const handleDropDb = useCallback(
        (dbName: string) => {
            setConfirm({
                open: true,
                title: t('postgres.menu.dropDb'),
                danger: true,
                message: t('db:postgres.confirmDropDb', { name: dbName, defaultValue: `确定要永久删除数据库 "${dbName}" 吗？此操作不可撤销！` }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        await API.postgresDropDatabase(serverId, dbName)
                        await refreshDatabasesOnly()
                    } catch (e: any) {
                        message.error(t('postgres.roles.dropFail', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, refreshDatabasesOnly, t, message]
    )

    const handleDropSchema = useCallback(
        (dbName: string, schema: string) => {
            setConfirm({
                open: true,
                title: t('postgres.menu.dropSchema'),
                danger: true,
                message: t('db:postgres.confirmDropSchema', {
                    name: schema,
                    defaultValue: `确定要级联删除 Schema "${schema}" (CASCADE) 及其下的所有表、视图和函数吗？`,
                }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        await API.postgresDropSchema(serverId, dbName, schema, true)
                        await loadSchemas(dbName)
                    } catch (e: any) {
                        message.error(t('postgres.roles.dropFail', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, loadSchemas, t, message]
    )

    const handleDropTable = useCallback(
        (dbName: string, schema: string, table: string) => {
            setConfirm({
                open: true,
                title: t('postgres.menu.dropTable'),
                danger: true,
                message: t('db:postgres.confirmDropTable', {
                    name: `${schema}.${table}`,
                    defaultValue: `确定要级联删除表 "${schema}.${table}" (CASCADE) 吗？此操作不可撤销！`,
                }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        await API.postgresDropTable(serverId, dbName, schema, table, true)
                        await loadTables(dbName, schema)
                        handleCloseTab(`tbl_${dbName}_${schema}_${table}`)
                    } catch (e: any) {
                        message.error(t('postgres.roles.dropFail', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, loadTables, handleCloseTab, t, message]
    )

    const handleTruncateTable = useCallback(
        (dbName: string, schema: string, table: string) => {
            setConfirm({
                open: true,
                title: t('postgres.menu.truncateTable'),
                danger: true,
                message: t('db:postgres.confirmTruncateTable', {
                    name: `${schema}.${table}`,
                    defaultValue: `确定要清空表 "${schema}.${table}" 的所有数据吗？`,
                }),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    try {
                        await API.postgresTruncateTable(serverId, dbName, schema, table, true, false)
                        await loadTables(dbName, schema)
                    } catch (e: any) {
                        message.error(t('postgres.roles.opFail', { error: e.message || e }))
                    }
                },
            })
        },
        [serverId, loadTables, t, message]
    )

    return {
        databases,
        schemasMap,
        tablesMap,
        expandedKeys,
        setExpandedKeys,
        loadingTree,
        loadingDbs,
        loadingSchemas,
        confirm,
        setConfirm,
        emptyConfirm,
        getTableAdapter,
        getSqlAdapter,
        loadTables,
        loadSchemas,
        refreshDatabasesOnly,
        initConnection,
        handleDropDb,
        handleDropSchema,
        handleDropTable,
        handleTruncateTable,
    }
}
