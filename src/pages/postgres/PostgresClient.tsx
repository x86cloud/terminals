import { DbContextBar } from '@/components/db/Workspace'
import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Table, Play, Activity, Users, Network, Code2 } from 'lucide-react'
import { PostgresSessionInfo } from '@/types'
import { PostgresTabItem } from './postgresTypes'
import TabBar, { TabItem } from '@/components/common/TabBar'
import DbDataTab from '@/components/db/DataTab'
import DbSqlEditor from '@/components/db/SqlEditor'
import { useDbWorkspaceTabs } from '@/components/db/hooks/useDbWorkspaceTabs'
import StatusPanel from './StatusPanel'
import RolesPanel from './RolesPanel'
import FunctionsPanel from './FunctionsPanel'
import ErDiagram from './ErDiagram'
import { CreateDbModal, CreateSchemaModal, CreateTableModal } from './ObjModal'
import { ExportModal, ImportModal } from './IoModal'
import { ConfirmModal } from '@/components/Modal'
import { usePostgresMetadata } from './usePostgresMetadata'
import PostgresSidebarTree from './PostgresSidebarTree'
import pg from './PostgresClient.module.less'

interface Props {
    session: PostgresSessionInfo
    active?: boolean
    onClose: () => void
    onChange?: (id: string, database: string) => void
}

export default function PostgresClient({ session, active = true, onClose: _onClose, onChange }: Props) {
    const { t } = useTranslation(['db', 'common'])
    const serverId = session.serverId
    const [currentDb, setCurrentDb] = useState<string>(session.database || '')
    const [currentSchema, setCurrentSchema] = useState<string>(session.schema || 'public')

    const scope = 'postgres:' + session.id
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
    } = useDbWorkspaceTabs<PostgresTabItem>(
        scope,
        [{ key: 'status', label: t('postgres.tabStatus'), type: 'status', dbName: session.database || '', closable: false }],
        'status'
    )

    const meta = usePostgresMetadata({
        scope,
        serverId,
        defaultDatabase: React.useRef(session.database).current,
        setCurrentDb,
        tabs,
        forceCloseTabs,
        refreshTabs,
    })

    const [createDbOpen, setCreateDbOpen] = useState(false)
    const [createSchemaOpen, setCreateSchemaOpen] = useState(false)
    const [createTableOpen, setCreateTableOpen] = useState(false)
    const [exportModal, setExportModal] = useState<{ open: boolean; db: string; schema: string; table: string } | null>(null)
    const [importModal, setImportModal] = useState<{ open: boolean; db: string; schema: string; table: string } | null>(null)

    useEffect(() => {
        void meta.initConnection()
    }, [meta.initConnection])

    const openTableTab = useCallback(
        (dbName: string, schema: string, table: string) => {
            openOrActivateTab({
                key: JSON.stringify(['table', dbName, schema, table]),
                label: `${dbName}.${schema}.${table}`,
                type: 'data',
                dbName,
                schema,
                table,
                closable: true,
            })
        },
        [openOrActivateTab]
    )

    const openErTab = useCallback(
        (dbName: string, schema: string) => {
            openOrActivateTab({
                key: `er_${dbName}_${schema}`,
                label: t('postgres.tabEr', { schema }),
                type: 'er',
                dbName,
                schema,
                closable: true,
            })
        },
        [openOrActivateTab, t]
    )

    const openFunctionsTab = useCallback(
        (dbName: string, schema: string) => {
            openOrActivateTab({
                key: `func_${dbName}_${schema}`,
                label: t('postgres.tabFuncs', { schema }),
                type: 'functions',
                dbName,
                schema,
                closable: true,
            })
        },
        [openOrActivateTab, t]
    )

    const openRolesTab = useCallback(() => {
        openOrActivateTab({
            key: 'roles',
            label: t('postgres.tabRoles'),
            type: 'roles',
            dbName: currentDb,
            closable: true,
        })
    }, [openOrActivateTab, currentDb, t])

    const openSqlTab = useCallback(
        (dbName?: string) => {
            const target = dbName !== undefined ? dbName : currentDb
            const sqlCount = tabs.filter((item) => item.type === 'sql').length + 1
            openOrActivateTab({
                key: `sql_${Date.now()}_${sqlCount}`,
                label: target ? `${target} (SQL)` : t('postgres.tabSql'),
                type: 'sql',
                dbName: target,
                closable: true,
            })
        },
        [currentDb, tabs, openOrActivateTab, t]
    )

    const tabItems: TabItem[] = useMemo(() => {
        return tabs.map((tItem) => {
            let icon: React.ReactNode = null
            let label = tItem.label

            if (tItem.type === 'status') {
                icon = <Activity size={13} />
                label = t('postgres.tabStatus')
            } else if (tItem.type === 'sql') {
                icon = <Play size={13} />
                label = tItem.dbName ? `${tItem.dbName} (SQL)` : t('postgres.tabSql')
            } else if (tItem.type === 'data') {
                icon = <Table size={13} />
            } else if (tItem.type === 'roles') {
                icon = <Users size={13} />
                label = t('postgres.tabRoles')
            } else if (tItem.type === 'functions') {
                icon = <Code2 size={13} />
                if (tItem.schema) label = t('postgres.tabFuncs', { schema: tItem.schema })
            } else if (tItem.type === 'er') {
                icon = <Network size={13} />
                if (tItem.schema) label = t('postgres.tabEr', { schema: tItem.schema })
            }

            return { key: tItem.key, label, icon, closable: tItem.closable }
        })
    }, [tabs, t])

    const selected = tabs.find(item => item.key === activeTabKey)
    return (
        <div className={pg.client}>
            <PostgresSidebarTree
                serverId={serverId}
                sessionId={session.id}
                currentDb={currentDb}
                setCurrentDb={setCurrentDb}
                setCurrentSchema={setCurrentSchema}
                onChange={onChange}
                databases={meta.databases}
                schemasMap={meta.schemasMap}
                tablesMap={meta.tablesMap}
                expandedKeys={meta.expandedKeys}
                setExpandedKeys={meta.setExpandedKeys}
                loadingTree={meta.loadingTree}
                loadingDbs={meta.loadingDbs}
                loadingSchemas={meta.loadingSchemas}
                tabs={tabs}
                activeTabKey={activeTabKey}
                loadSchemas={meta.loadSchemas}
                loadTables={meta.loadTables}
                initConnection={meta.initConnection}
                openTableTab={openTableTab}
                openErTab={openErTab}
                openFunctionsTab={openFunctionsTab}
                openRolesTab={openRolesTab}
                openSqlTab={openSqlTab}
                handleDropDb={meta.handleDropDb}
                handleDropSchema={meta.handleDropSchema}
                handleDropTable={meta.handleDropTable}
                handleTruncateTable={meta.handleTruncateTable}
                setCreateDbOpen={setCreateDbOpen}
                setCreateSchemaOpen={setCreateSchemaOpen}
                setCreateTableOpen={setCreateTableOpen}
                setExportModal={setExportModal}
                setImportModal={setImportModal}
            />

            <main className={pg.mainArea}>
                <TabBar
                    items={tabItems}
                    activeKey={activeTabKey}
                    onChange={setActiveTabKey}
                    onClose={handleCloseTab}
                    onCloseAll={handleCloseAllTabs}
                    onCloseLeft={handleCloseLeftTabs}
                    onCloseRight={handleCloseRightTabs}
                    size="middle"
                    className={pg.tabBar}
                />

                <div className={pg.tabContent}>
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
                                {tItem.type === 'status' && (
                                    <StatusPanel
                                        serverId={serverId}
                                        dbName={currentDb}
                                        active={active}
                                        visible={isVisible}
                                        connected={meta.isReady && session.connected && (!session.reconnectState || session.reconnectState === 'connected')}
                                    />
                                )}
                                {tItem.type === 'sql' && (
                                    <DbSqlEditor
                                        key={tItem.key}
                                        adapter={meta.getSqlAdapter(tItem.dbName || currentDb, currentSchema)}
                                        initialSql={tItem.sqlText}
                                    />
                                )}
                                {tItem.type === 'data' && tItem.schema && tItem.table && (
                                    <DbDataTab
                                        scope={scope}
                                        tabKey={tItem.key}
                                        key={tItem.key}
                                        adapter={meta.getTableAdapter(tItem.dbName, tItem.schema, tItem.table)}
                                        active={tabActive}
                                        refreshToken={tItem.refreshSeq}
                                        onClose={() => handleCloseTab(tItem.key)}
                                    />
                                )}
                                {tItem.type === 'roles' && <RolesPanel serverId={serverId} dbName={currentDb} />}
                                {tItem.type === 'functions' && tItem.schema && (
                                    <FunctionsPanel serverId={serverId} dbName={tItem.dbName} schema={tItem.schema} />
                                )}
                                {tItem.type === 'er' && tItem.schema && (
                                    <ErDiagram serverId={serverId} dbName={tItem.dbName} schema={tItem.schema} />
                                )}
                            </div>
                        )
                    })}
                </div>

                <DbContextBar engine="PostgreSQL" session={session} path={[selected?.type === 'status' ? currentDb : selected?.dbName, selected?.schema, selected?.table]} />
            </main>

            <CreateDbModal
                open={createDbOpen}
                serverId={serverId}
                onClose={() => setCreateDbOpen(false)}
                onSuccess={meta.refreshDatabasesOnly}
            />

            <CreateSchemaModal
                open={createSchemaOpen}
                serverId={serverId}
                dbName={currentDb}
                onClose={() => setCreateSchemaOpen(false)}
                onSuccess={() => meta.loadSchemas(currentDb)}
            />

            <CreateTableModal
                open={createTableOpen}
                serverId={serverId}
                dbName={currentDb}
                schema={currentSchema}
                onClose={() => setCreateTableOpen(false)}
                onSuccess={() => meta.loadTables(currentDb, currentSchema)}
            />

            {exportModal && (
                <ExportModal
                    open={exportModal.open}
                    serverId={serverId}
                    dbName={exportModal.db}
                    schema={exportModal.schema}
                    tableName={exportModal.table}
                    onClose={() => setExportModal(null)}
                />
            )}

            {importModal && (
                <ImportModal
                    open={importModal.open}
                    serverId={serverId}
                    dbName={importModal.db}
                    schema={importModal.schema}
                    tableName={importModal.table}
                    onClose={() => setImportModal(null)}
                    onSuccess={() => meta.loadTables(importModal.db, importModal.schema)}
                />
            )}

            <ConfirmModal state={meta.confirm} onCancel={() => meta.setConfirm(meta.emptyConfirm)} />
        </div>
    )
}
