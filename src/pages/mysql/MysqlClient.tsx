import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { Table as TableIcon, Play, Activity, Users, Network } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { MysqlSessionInfo } from '@/types'
import { MysqlTabItem, Schema } from './mysqlTypes'
import TabBar, { TabItem } from '@/components/common/TabBar'
import DbDataTab from '@/components/db/DataTab'
import DbSqlEditor from '@/components/db/SqlEditor'
import { useDbWorkspaceTabs } from '@/components/db/hooks/useDbWorkspaceTabs'
import StatusPanel from './StatusPanel'
import UsersPanel from './UsersPanel'
import ErDiagram from './ErDiagram'
import ObjModal from './ObjModal'
import { CreateTableModal } from '@/components/db/CreateTableModal'
import IoModal from './IoModal'
import { ConfirmModal } from '@/components/Modal'
import { useMysqlClientActions } from './useMysqlClientActions'
import MysqlSidebarTree from './MysqlSidebarTree'
import my from './MysqlClient.module.less'

interface Props {
    session: MysqlSessionInfo
    active?: boolean
    onClose: () => void
    onChange?: (id: string, database: string) => void
}

export default function MysqlClient({ session, active = true, onClose: _onClose, onChange }: Props) {
    const { t } = useTranslation(['db', 'common'])
    const serverId = session.serverId || session.id
    const [currentDb, setCurrentDb] = useState<string>(session.database || '')

    const {
        tabs,
        activeTabKey,
        setActiveTabKey,
        openOrActivateTab,
        handleCloseTab,
        handleCloseAllTabs,
        handleCloseLeftTabs,
        handleCloseRightTabs,
    } = useDbWorkspaceTabs<MysqlTabItem>(
        [{ key: 'status', label: 'dashboard', type: 'status', dbName: session.database || '', closable: false }],
        'status'
    )

    const actions = useMysqlClientActions({
        serverId,
        defaultDatabase: session.database,
        currentDb,
        setCurrentDb,
        handleCloseTab,
    })

    useEffect(() => {
        void actions.initConnection()
    }, [actions.initConnection])

    useEffect(() => {
        if (!actions.isReady) return
        if (activeTabKey === 'status') void actions.loadStatus()
        if (activeTabKey === 'users') void actions.loadUsers()
    }, [actions.isReady, activeTabKey, actions.loadStatus, actions.loadUsers])

    const openTableTab = useCallback(
        (dbName: string, table: string) => {
            openOrActivateTab({
                key: `tbl_${dbName}_${table}`,
                label: `${dbName}.${table}`,
                type: 'data',
                dbName,
                table,
                closable: true,
            })
        },
        [openOrActivateTab]
    )

    const openErTab = useCallback(
        async (dbName: string) => {
            const tabKey = `er_${dbName}`
            if (!actions.schemaMap[dbName]) {
                actions.setErBusyMap((prev) => ({ ...prev, [dbName]: true }))
                try {
                    const s = await API.mysqlSchema(serverId, dbName)
                    if (s) actions.setSchemaMap((prev) => ({ ...prev, [dbName]: s as Schema }))
                } catch (e) {
                    console.warn(t('db:mysql.loadErFailed'), e)
                } finally {
                    actions.setErBusyMap((prev) => ({ ...prev, [dbName]: false }))
                }
            }
            openOrActivateTab({
                key: tabKey,
                label: t('db:mysql.erDiagram', { dbName }),
                type: 'er',
                dbName,
                closable: true,
            })
        },
        [actions, serverId, openOrActivateTab, t]
    )

    const openUsersTab = useCallback(() => {
        openOrActivateTab({
            key: 'users',
            label: t('db:mysql.usersGrants'),
            type: 'users',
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
                label: target ? `${target} (SQL)` : t('db:mysql.sqlEditor'),
                type: 'sql',
                dbName: target,
                closable: true,
            })
        },
        [currentDb, tabs, openOrActivateTab, t]
    )

    const tabItems: TabItem[] = useMemo(() => {
        return tabs.map((item) => {
            let icon: React.ReactNode = null
            if (item.type === 'status') icon = <Activity size={13} />
            else if (item.type === 'sql') icon = <Play size={13} />
            else if (item.type === 'data') icon = <TableIcon size={13} />
            else if (item.type === 'users') icon = <Users size={13} />
            else if (item.type === 'er') icon = <Network size={13} />

            let label = item.label
            if (item.type === 'status') label = t('db:mysql.dashboard')
            else if (item.type === 'sql') label = item.dbName ? `${item.dbName} (SQL)` : t('db:mysql.sqlEditor')
            else if (item.type === 'users') label = t('db:mysql.usersGrants')
            else if (item.type === 'er') label = t('db:mysql.erDiagram', { dbName: item.dbName })

            return { key: item.key, label, icon, closable: item.closable }
        })
    }, [tabs, t])

    return (
        <div className={my.client}>
            <MysqlSidebarTree
                serverId={serverId}
                currentDb={currentDb}
                setCurrentDb={setCurrentDb}
                onChange={onChange}
                databases={actions.databases}
                tablesMap={actions.tablesMap}
                expandedKeys={actions.expandedKeys}
                setExpandedKeys={actions.setExpandedKeys}
                loadingTree={actions.loadingTree}
                loadingDbs={actions.loadingDbs}
                tabs={tabs}
                activeTabKey={activeTabKey}
                loadTables={actions.loadTables}
                initConnection={actions.initConnection}
                openTableTab={openTableTab}
                openErTab={openErTab}
                openUsersTab={openUsersTab}
                openSqlTab={openSqlTab}
                handleBackupDb={actions.handleBackupDb}
                handleDropDb={actions.handleDropDb}
                handleTruncateTable={actions.handleTruncateTable}
                handleDropTable={actions.handleDropTable}
                setObjName={actions.setObjName}
                setObjExtra={actions.setObjExtra}
                setObjModal={actions.setObjModal}
                setIoTable={actions.setIoTable}
                setIoModal={actions.setIoModal}
            />

            <main className={my.mainArea}>
                <TabBar
                    items={tabItems}
                    activeKey={activeTabKey}
                    onChange={setActiveTabKey}
                    onClose={handleCloseTab}
                    onCloseAll={handleCloseAllTabs}
                    onCloseLeft={handleCloseLeftTabs}
                    onCloseRight={handleCloseRightTabs}
                    size="middle"
                    className={my.tabBar}
                />

                <div className={my.tabContent}>
                    {tabs.map((tabItem) => {
                        const isVisible = tabItem.key === activeTabKey
                        const tabActive = active && isVisible
                        return (
                            <div
                                key={tabItem.key}
                                style={{
                                    display: isVisible ? 'flex' : 'none',
                                    flexDirection: 'column',
                                    flex: 1,
                                    minHeight: 0,
                                    minWidth: 0,
                                }}
                            >
                                {tabItem.type === 'data' && tabItem.table && (
                                    <DbDataTab
                                        adapter={actions.getTableAdapter(tabItem.dbName, tabItem.table)}
                                        active={tabActive}
                                        onClose={() => handleCloseTab(tabItem.key)}
                                    />
                                )}
                                {tabItem.type === 'sql' && (
                                    <DbSqlEditor adapter={actions.getSqlAdapter(tabItem.dbName)} />
                                )}
                                {tabItem.type === 'status' && (
                                    <StatusPanel
                                        sessionId={serverId}
                                        active={tabActive}
                                        status={actions.status}
                                        variables={actions.variables}
                                        processList={actions.processList}
                                        slowLog={actions.slowLog}
                                        busy={actions.statusBusy}
                                        onRefresh={actions.loadStatus}
                                    />
                                )}
                                {tabItem.type === 'users' && (
                                    <UsersPanel
                                        sessionId={serverId}
                                        databases={actions.databases}
                                        users={actions.users}
                                        selUser={actions.selUser}
                                        grants={actions.grants}
                                        onSelect={actions.viewGrants}
                                        onRefreshUsers={actions.loadUsers}
                                        onRefreshGrants={() => {
                                            if (actions.selUser) void actions.viewGrants(actions.selUser.user, actions.selUser.host)
                                        }}
                                    />
                                )}
                                {tabItem.type === 'er' && (
                                    <ErDiagram
                                        schema={actions.schemaMap[tabItem.dbName] || { tables: [], foreignKeys: [] }}
                                        busy={!!actions.erBusyMap[tabItem.dbName]}
                                    />
                                )}
                            </div>
                        )
                    })}
                </div>

                <footer className={my.statusBar}>
                    <span>
                        MySQL · {session.host}:{session.port} | {t('db:mysql.statusBar.currentDb', { db: currentDb || t('db:mysql.statusBar.unselected') })}
                    </span>
                    <span>
                        {t('db:mysql.statusBar.dbCount', { count: actions.databases.length })} | {t('db:mysql.statusBar.statusNormal')}
                    </span>
                </footer>
            </main>

            <CreateTableModal
                open={actions.objModal === 'createtable'}
                dialect="mysql"
                title={currentDb ? t('db:objModal.createtableIn', { db: currentDb }) : t('db:objModal.createtable')}
                busy={actions.objBusy}
                errorMsg={actions.objMsg}
                onClose={() => actions.setObjModal(null)}
                onConfirm={(tableName, defs) => actions.doCreateTable(tableName, defs, openTableTab)}
            />

            {actions.objModal && actions.objModal !== 'createtable' && (
                <ObjModal
                    kind={actions.objModal}
                    db={currentDb}
                    busy={actions.objBusy}
                    msg={actions.objMsg}
                    name={actions.objName}
                    extra={actions.objExtra}
                    unique={actions.objUnique}
                    onName={actions.setObjName}
                    onExtra={actions.setObjExtra}
                    onUnique={actions.setObjUnique}
                    onClose={() => actions.setObjModal(null)}
                    onConfirm={() => void actions.doObjAction(openTableTab)}
                />
            )}

            {actions.ioModal && (
                <IoModal
                    kind={actions.ioModal}
                    table={actions.ioTable}
                    sqlText=""
                    busy={actions.ioBusy}
                    msg={actions.ioMsg}
                    onClose={() => actions.setIoModal(null)}
                    onExport={actions.doExport}
                    onImport={actions.doImport}
                />
            )}

            <ConfirmModal state={actions.confirm} onCancel={() => actions.setConfirm(actions.emptyConfirm)} />
        </div>
    )
}
