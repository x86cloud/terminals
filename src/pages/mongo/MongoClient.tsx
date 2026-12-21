import { DbContextBar } from '@/components/db/Workspace'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/components/ui'
import { Activity, Play, Shield, Table as TableIcon } from 'lucide-react'
import { API } from '@/api'
import { MongoCollectionInfo, MongoDatabaseInfo, MongoSessionInfo } from '@/types'
import { MongoTabItem } from './mongoTypes'
import TabBar, { TabItem } from '@/components/common/TabBar'
import MongoSidebarTree from './MongoSidebarTree'
import DataTab from './DataTab'
import MqlEditor from './MqlEditor'
import StatusPanel from './StatusPanel'
import UsersTab from './UsersTab'
import ObjModal, { MongoObjModalKind } from './ObjModal'
import IoModal from './IoModal'
import m from './MongoClient.module.less'

interface Props {
    session: MongoSessionInfo
    onClose: () => void
    onChange?: (id: string, database: string) => void
    active?: boolean
}

export default function MongoClient({ session, onClose: _onClose, onChange, active = true }: Props) {
    const { t } = useTranslation(['db', 'common'])
    const id = session.id
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const initialDbRef = useRef(session.database)
    const truncateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    useEffect(() => () => {
        if (truncateTimerRef.current) clearTimeout(truncateTimerRef.current)
    }, [])

    const [currentDb, setCurrentDb] = useState<string>(session.database || '')
    const [databases, setDatabases] = useState<string[]>([])
    const [collectionsMap, setCollectionsMap] = useState<Record<string, MongoCollectionInfo[]>>({})
    const [expandedKeys, setExpandedKeys] = useState<string[]>([])
    const [loadingTree, setLoadingTree] = useState(false)

    const initialTabs: MongoTabItem[] = [
        {
            key: 'status',
            label: t('mongo.client.statusTab', '性能监控'),
            type: 'status',
            dbName: session.database || '',
            closable: false,
        },
    ]
    const [tabs, setTabs] = useState<MongoTabItem[]>(initialTabs)
    const [activeTabKey, setActiveTabKey] = useState<string>('status')

    const [objModal, setObjModal] = useState<MongoObjModalKind | null>(null)
    const [objDb, setObjDb] = useState<string>('')
    const [objColl, setObjColl] = useState<string>('')
    const [objName, setObjName] = useState('')
    const [objBusy, setObjBusy] = useState(false)
    const [objMsg, setObjMsg] = useState('')
    const [exportModal, setExportModal] = useState<{ db: string; coll: string } | null>(null)

    const loadCollections = useCallback(
        async (dbName: string) => {
            if (!dbName) return
            try {
                const list = await API.mongoCollections(id, dbName)
                setCollectionsMap((prev) => ({ ...prev, [dbName]: list || [] }))
            } catch (e: any) {
                console.error(t('mongo.client.loadCollFail', { db: dbName, error: e?.message || e, defaultValue: `加载集合失败 [${dbName}]:` }), e)
            }
        },
        [id, t]
    )

    const initConnection = useCallback(async () => {
        setLoadingTree(true)
        try {
            const dbs: MongoDatabaseInfo[] = await API.mongoDatabases(id)
            const dbNames = (dbs || []).map((d) => d.name)
            setDatabases(dbNames)

            if (initialDbRef.current) {
                if (dbNames.includes(initialDbRef.current)) {
                    setCurrentDb(initialDbRef.current)
                    await loadCollections(initialDbRef.current)
                    setExpandedKeys([`db_${initialDbRef.current}`])
                } else {
                    toast.warning(t('mongo.client.dbNotFound', { db: initialDbRef.current, defaultValue: `未找到指定的默认数据库: ${initialDbRef.current}` }))
                    setCurrentDb('')
                    setExpandedKeys([])
                }
            } else {
                setCurrentDb('')
                setExpandedKeys([])
            }
        } catch (e: any) {
            toast.error(t('mongo.client.connectFail', { error: e.message || e, defaultValue: `连接 MongoDB 失败: ${e.message || e}` }))
        } finally {
            setLoadingTree(false)
        }
    }, [id, loadCollections, t])

    useEffect(() => {
        void initConnection()
    }, [initConnection])

    const openCollectionTab = useCallback((dbName: string, collName: string, subTab?: 'documents' | 'indexes' | 'schema' | 'stream') => {
        const tabKey = `data:${dbName}.${collName}`
        setTabs((prev) => {
            const existingIdx = prev.findIndex((item) => item.key === tabKey)
            if (existingIdx >= 0) {
                if (subTab && prev[existingIdx].subTab !== subTab) {
                    const nextTabs = [...prev]
                    nextTabs[existingIdx] = { ...nextTabs[existingIdx], subTab }
                    return nextTabs
                }
                return prev
            }
            return [
                ...prev,
                {
                    key: tabKey,
                    label: collName,
                    type: 'data',
                    dbName,
                    collection: collName,
                    subTab: subTab || 'documents',
                    closable: true,
                },
            ]
        })
        setActiveTabKey(tabKey)
    }, [])

    const handleNewMqlTab = useCallback((dbName?: string) => {
        const target = dbName !== undefined ? dbName : currentDb
        const key = `mql_${Date.now()}`
        setTabs((prev) => {
            const nextId = prev.filter((item) => item.type === 'query').length + 1
            return [
                ...prev,
                {
                    key,
                    label: target ? `${target} (MQL)` : `MQL ${nextId}`,
                    type: 'query',
                    dbName: target,
                    closable: true,
                },
            ]
        })
        setActiveTabKey(key)
    }, [currentDb])

    const openUsersTab = useCallback((dbName?: string) => {
        const target = dbName || currentDb || 'admin'
        const tabKey = `users:${target}`
        setTabs((prev) => {
            if (prev.some((item) => item.key === tabKey)) return prev
            return [
                ...prev,
                {
                    key: tabKey,
                    label: `${target} (${t('mongo.client.usersTab', '用户权限')})`,
                    type: 'users',
                    dbName: target,
                    closable: true,
                },
            ]
        })
        setActiveTabKey(tabKey)
    }, [currentDb, t])

    const handleCloseTab = useCallback((targetKey: string) => {
        setTabs((prev) => {
            const target = prev.find((item) => item.key === targetKey)
            if (!target || !target.closable) return prev
            const idx = prev.findIndex((item) => item.key === targetKey)
            const nextTabs = prev.filter((item) => item.key !== targetKey)
            setActiveTabKey((cur) => {
                if (cur !== targetKey) return cur
                const nextActive = nextTabs[Math.max(0, idx - 1)]
                return nextActive ? nextActive.key : cur
            })
            return nextTabs
        })
    }, [])

    const handleCloseAllTabs = () => {
        const retained = tabs.filter((item) => !item.closable)
        setTabs(retained)
        if (retained.length > 0) setActiveTabKey(retained[0].key)
    }

    const handleCloseLeftTabs = (targetKey: string) => {
        const idx = tabs.findIndex((item) => item.key === targetKey)
        if (idx <= 0) return
        const nextTabs = tabs.filter((item, i) => i >= idx || !item.closable)
        setTabs(nextTabs)
        if (!nextTabs.some((item) => item.key === activeTabKey)) setActiveTabKey(targetKey)
    }

    const handleCloseRightTabs = (targetKey: string) => {
        const idx = tabs.findIndex((item) => item.key === targetKey)
        if (idx < 0 || idx >= tabs.length - 1) return
        const nextTabs = tabs.filter((item, i) => i <= idx || !item.closable)
        setTabs(nextTabs)
        if (!nextTabs.some((item) => item.key === activeTabKey)) setActiveTabKey(targetKey)
    }

    const handleObjConfirm = async (extra?: {
        capped?: boolean
        size?: number
        max?: number
        firstColl?: string
        isTimeseries?: boolean
        timeField?: string
        metaField?: string
        granularity?: string
        targetDb?: string
        copyData?: boolean
    }) => {
        if (!objModal) return
        setObjBusy(true)
        setObjMsg('')
        try {
            switch (objModal) {
                case 'createdb': {
                    await API.mongoCreateDatabase(id, objName, extra?.firstColl || 'default')
                    toast.success(t('mongo.client.dbCreated', { name: objName, defaultValue: `数据库 ${objName} 创建成功` }))
                    await initConnection()
                    break
                }
                case 'createcoll': {
                    if (extra?.capped || extra?.isTimeseries) {
                        await API.mongoCreateCollectionAdvanced(id, objDb, {
                            name: objName,
                            capped: Boolean(extra.capped),
                            size: extra.size,
                            max: extra.max,
                            isTimeseries: Boolean(extra.isTimeseries),
                            timeField: extra.timeField,
                            metaField: extra.metaField,
                            granularity: extra.granularity,
                        })
                    } else {
                        await API.mongoCreateCollection(id, objDb, objName)
                    }
                    toast.success(t('mongo.client.collCreated', { name: objName, defaultValue: `集合 ${objName} 创建成功` }))
                    await loadCollections(objDb)
                    openCollectionTab(objDb, objName)
                    break
                }
                case 'clonecoll': {
                    const targetDb = extra?.targetDb || objDb
                    const copyData = extra?.copyData ?? true
                    const count = await API.mongoCloneCollection(id, {
                        sourceDb: objDb,
                        sourceColl: objColl,
                        targetDb,
                        targetColl: objName,
                        copyData,
                    })
                    const copiedInfo = copyData ? t('mongo.client.copiedDocs', { count, defaultValue: ` (已拷贝 ${count} 条文档)` }) : ''
                    toast.success(t('mongo.client.collCloned', { targetDb, name: objName, copiedInfo, defaultValue: `集合已成功克隆至 ${targetDb}.${objName}${copiedInfo}` }))
                    await loadCollections(targetDb)
                    openCollectionTab(targetDb, objName)
                    break
                }
                case 'renamecoll': {
                    await API.mongoRenameCollection(id, objDb, objColl, objName)
                    toast.success(t('mongo.client.collRenamed', { name: objName, defaultValue: `集合已重命名为 ${objName}` }))
                    await loadCollections(objDb)
                    handleCloseTab(`data:${objDb}.${objColl}`)
                    openCollectionTab(objDb, objName)
                    break
                }
                case 'truncatecoll': {
                    const count = await API.mongoDeleteMany(id, objDb, objColl, '{}')
                    toast.success(t('mongo.client.collTruncated', { coll: objColl, count, defaultValue: `已清空集合 ${objColl} (${count} 条文档)` }))
                    const tabKey = `data:${objDb}.${objColl}`
                    if (tabs.some((item) => item.key === tabKey)) {
                        handleCloseTab(tabKey)
                        if (truncateTimerRef.current) clearTimeout(truncateTimerRef.current)
                        truncateTimerRef.current = setTimeout(() => openCollectionTab(objDb, objColl), 50)
                    }
                    break
                }
                case 'dropcoll': {
                    await API.mongoDropCollection(id, objDb, objColl)
                    toast.success(t('mongo.client.collDropped', { coll: objColl, defaultValue: `已删除集合 ${objColl}` }))
                    handleCloseTab(`data:${objDb}.${objColl}`)
                    await loadCollections(objDb)
                    break
                }
                case 'dropdb': {
                    await API.mongoDropDatabase(id, objDb)
                    toast.success(t('mongo.client.dbDropped', { db: objDb, defaultValue: `已删除数据库 ${objDb}` }))
                    setTabs((prev) => {
                        const kept = prev.filter((item) => !item.closable || item.dbName !== objDb)
                        setActiveTabKey((curr) => (kept.some((item) => item.key === curr) ? curr : kept[0]?.key || 'status'))
                        return kept
                    })
                    await initConnection()
                    break
                }
            }
            setObjModal(null)
        } catch (e: any) {
            setObjMsg(e.message || String(e))
        } finally {
            setObjBusy(false)
        }
    }

    const tabItems: TabItem[] = useMemo(() => {
        return tabs.map((item) => {
            let icon: React.ReactNode = <TableIcon size={13} />
            if (item.type === 'status') icon = <Activity size={13} color="#10b981" />
            else if (item.type === 'users') icon = <Shield size={13} color="#8b5cf6" />
            else if (item.type === 'query') icon = <Play size={13} color="#0ea5e9" />
            return { key: item.key, label: item.label, icon, closable: item.closable }
        })
    }, [tabs])

    const collectionsMapStrings = useMemo(() => {
        const out: Record<string, string[]> = {}
        for (const [dbk, cols] of Object.entries(collectionsMap)) {
            out[dbk] = (cols || []).map((c) => c.name)
        }
        return out
    }, [collectionsMap])

    const selectedTreeKeys = useMemo(() => {
        const activeTab = tabs.find((item) => item.key === activeTabKey)
        if (!activeTab) return []
        if (activeTab.type === 'data' && activeTab.dbName && activeTab.collection) {
            return [`coll_${activeTab.dbName}_${activeTab.collection}`]
        }
        return []
    }, [tabs, activeTabKey])

    const selected = tabs.find(item => item.key === activeTabKey)
    return (
        <div className={m.client}>
            <MongoSidebarTree
                session={session}
                currentDb={currentDb}
                databases={databases}
                collectionsMap={collectionsMap}
                expandedKeys={expandedKeys}
                setExpandedKeys={setExpandedKeys}
                selectedTreeKeys={selectedTreeKeys}
                loadingTree={loadingTree}
                onRefreshTree={() => void initConnection()}
                onSelectDb={(dbName) => {
                    setCurrentDb(dbName)
                    onChangeRef.current?.(id, dbName)
                }}
                onLoadCollections={loadCollections}
                onOpenCollection={openCollectionTab}
                onNewMql={handleNewMqlTab}
                onOpenUsers={openUsersTab}
                onOpenObjModal={(kind, db, coll, name) => {
                    setObjDb(db)
                    setObjColl(coll)
                    setObjName(name)
                    setObjMsg('')
                    setObjModal(kind)
                }}
                onOpenExport={(db, coll) => setExportModal({ db, coll })}
            />

            <main className={m.mainArea}>
                <TabBar
                    items={tabItems}
                    activeKey={activeTabKey}
                    onChange={setActiveTabKey}
                    onClose={handleCloseTab}
                    onCloseAll={handleCloseAllTabs}
                    onCloseLeft={handleCloseLeftTabs}
                    onCloseRight={handleCloseRightTabs}
                    size="middle"
                    className={m.tabBar}
                />

                <div className={m.tabContent}>
                    {tabs.map((item) => {
                        const isVisible = item.key === activeTabKey
                        return (
                            <div
                                key={item.key}
                                style={{
                                    display: isVisible ? 'flex' : 'none',
                                    flexDirection: 'column',
                                    flex: 1,
                                    minHeight: 0,
                                    height: '100%',
                                }}
                            >
                                {item.type === 'data' && item.collection && (
                                    <DataTab
                                        session={session}
                                        db={item.dbName}
                                        collection={item.collection}
                                        initialSubTab={item.subTab}
                                        active={active && isVisible}
                                        onClose={() => handleCloseTab(item.key)}
                                    />
                                )}
                                {item.type === 'query' && (
                                    <MqlEditor
                                        session={session}
                                        databases={databases}
                                        currentDb={item.dbName || currentDb}
                                        onChangeDb={(db) => {
                                            setCurrentDb(db)
                                            onChange?.(id, db)
                                        }}
                                        collectionsMap={collectionsMapStrings}
                                    />
                                )}
                                {item.type === 'status' && (
                                    <StatusPanel
                                        session={session}
                                        databases={databases}
                                        active={active}
                                        visible={isVisible}
                                        connected={session.connected && (!session.reconnectState || session.reconnectState === 'connected')}
                                    />
                                )}
                                {item.type === 'users' && (
                                    <UsersTab session={session} databases={databases} currentDb={item.dbName || currentDb} />
                                )}
                            </div>
                        )
                    })}
                </div>
            <DbContextBar engine="MongoDB" session={session} path={[selected?.dbName || currentDb, selected?.collection]} />
            </main>

            {objModal && (
                <ObjModal
                    kind={objModal}
                    db={objDb}
                    coll={objColl}
                    busy={objBusy}
                    msg={objMsg}
                    name={objName}
                    databases={databases}
                    onName={setObjName}
                    onClose={() => setObjModal(null)}
                    onConfirm={handleObjConfirm}
                />
            )}

            {exportModal && (
                <IoModal
                    sessionId={id}
                    db={exportModal.db}
                    coll={exportModal.coll}
                    currentDocs={[]}
                    filter="{}"
                    onClose={() => setExportModal(null)}
                />
            )}
        </div>
    )
}
