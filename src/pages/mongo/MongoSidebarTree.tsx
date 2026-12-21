import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Button, Inline, Tag, Tooltip, toast, type DropdownItem } from '@/components/ui'
import Tree from '@/components/common/Tree'
import {
    Activity,
    Copy,
    CopyPlus,
    Database,
    Download,
    Edit,
    Layers,
    Play,
    Plus,
    RotateCw,
    Shield,
    SlidersHorizontal,
    Table as TableIcon,
    Trash2,
} from 'lucide-react'
import ObjectSearch from '@/components/db/ObjectSearch'
import { API } from '@/api'
import ClientIcon from '@/components/ClientIcon'
import { MongoCollectionInfo, MongoSessionInfo } from '@/types'
import { copyText } from '@/utils'
import { MongoObjModalKind } from './ObjModal'
import m from './MongoClient.module.less'

interface Props {
    session: MongoSessionInfo
    currentDb: string
    databases: string[]
    collectionsMap: Record<string, MongoCollectionInfo[]>
    expandedKeys: string[]
    setExpandedKeys: React.Dispatch<React.SetStateAction<string[]>>
    selectedTreeKeys: string[]
    loadingTree: boolean
    onRefreshTree: () => void
    onSelectDb: (dbName: string) => void
    onLoadCollections: (dbName: string) => Promise<void>
    onOpenCollection: (dbName: string, collName: string, subTab?: 'documents' | 'indexes' | 'schema' | 'stream') => void
    onNewMql: (dbName?: string) => void
    onOpenUsers: (dbName?: string) => void
    onOpenObjModal: (kind: MongoObjModalKind, db: string, coll: string, name: string) => void
    onOpenExport: (db: string, coll: string) => void
}

type TreeCtxState =
    | { open: boolean; x: number; y: number; kind: 'db'; dbName: string }
    | { open: boolean; x: number; y: number; kind: 'coll'; dbName: string; collName: string }

export default function MongoSidebarTree({
    session,
    currentDb,
    databases,
    collectionsMap,
    expandedKeys,
    setExpandedKeys,
    selectedTreeKeys,
    loadingTree,
    onRefreshTree,
    onSelectDb,
    onLoadCollections,
    onOpenCollection,
    onNewMql,
    onOpenUsers,
    onOpenObjModal,
    onOpenExport,
}: Props) {
    const { t } = useTranslation(['db', 'common'])
    const [ctxMenu, setCtxMenu] = useState<TreeCtxState | null>(null)
    const menuRef = useRef<HTMLDivElement | null>(null)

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
    }, [ctxMenu?.open])

    const treeData = useMemo(() => {
        return databases.map((dbName) => {
            const colls = collectionsMap[dbName] || []
            return {
                key: `db_${dbName}`,
                title: dbName,
                raw: { type: 'db', dbName },
                isLeaf: false,
                children: colls.map((c) => ({
                    key: `coll_${dbName}_${c.name}`,
                    title: c.name,
                    raw: { type: 'coll', db: dbName, coll: c },
                    isLeaf: true,
                })),
            }
        })
    }, [collectionsMap, databases])

    const menuItems: DropdownItem[] = useMemo(() => {
        if (!ctxMenu) return []
        if (ctxMenu.kind === 'db') {
            const dbName = ctxMenu.dbName
            return [
                {
                    key: 'new-mql',
                    icon: <Play size={13} />,
                    label: t('mongo.client.newMql', '新建 MQL 查询'),
                    onClick: () => {
                        onSelectDb(dbName)
                        onNewMql(dbName)
                    },
                },
                {
                    key: 'users',
                    icon: <Shield size={13} />,
                    label: t('mongo.client.manageUsers', '用户与权限管理'),
                    onClick: () => {
                        onSelectDb(dbName)
                        onOpenUsers(dbName)
                    },
                },
                {
                    key: 'new-coll',
                    icon: <Plus size={13} />,
                    label: t('mongo.client.newColl', '新建集合'),
                    onClick: () => onOpenObjModal('createcoll', dbName, '', ''),
                },
                {
                    key: 'refresh',
                    icon: <RotateCw size={13} />,
                    label: t('mongo.client.refreshColls', '刷新集合'),
                    onClick: () => onLoadCollections(dbName),
                },
                {
                    key: 'copy-name',
                    icon: <Copy size={13} />,
                    label: t('mongo.client.copyDbName', '复制数据库名'),
                    onClick: async () => {
                        if (await copyText(dbName)) toast.success(t('mongo.client.copiedDbName', '已复制数据库名'))
                    },
                },
                { key: 'div-db', divider: true },
                {
                    key: 'drop-db',
                    icon: <Trash2 size={13} />,
                    danger: true,
                    label: t('mongo.client.dropDb', '删除数据库'),
                    onClick: () => onOpenObjModal('dropdb', dbName, '', dbName),
                },
            ]
        }

        const { dbName, collName } = ctxMenu
        return [
            {
                key: 'open-data',
                icon: <TableIcon size={13} />,
                label: t('mongo.client.browseData', '浏览数据 (Table / JSON)'),
                onClick: () => onOpenCollection(dbName, collName, 'documents'),
            },
            {
                key: 'open-indexes',
                icon: <Layers size={13} />,
                label: t('mongo.client.manageIndexes', '管理索引'),
                onClick: () => onOpenCollection(dbName, collName, 'indexes'),
            },
            {
                key: 'open-schema',
                icon: <SlidersHorizontal size={13} />,
                label: t('mongo.client.schemaValidation', '模型结构校验'),
                onClick: () => onOpenCollection(dbName, collName, 'schema'),
            },
            {
                key: 'open-stream',
                icon: <Activity size={13} />,
                label: t('mongo.client.changeStream', '变更流监听'),
                onClick: () => onOpenCollection(dbName, collName, 'stream'),
            },
            { key: 'div-coll-1', divider: true },
            {
                key: 'export',
                icon: <Download size={13} />,
                label: t('mongo.client.exportData', '导出数据 (JSON / CSV)'),
                onClick: () => onOpenExport(dbName, collName),
            },
            {
                key: 'clone-coll',
                icon: <CopyPlus size={13} />,
                label: t('mongo.client.cloneColl', '克隆集合 (结构/数据)'),
                onClick: () => onOpenObjModal('clonecoll', dbName, collName, `${collName}_copy`),
            },
            {
                key: 'truncate',
                icon: <Trash2 size={13} />,
                label: t('mongo.client.truncateColl', '清空集合数据'),
                onClick: () => onOpenObjModal('truncatecoll', dbName, collName, collName),
            },
            {
                key: 'rename',
                icon: <Edit size={13} />,
                label: t('mongo.client.renameColl', '重命名集合'),
                onClick: () => onOpenObjModal('renamecoll', dbName, collName, collName),
            },
            {
                key: 'copy-name',
                icon: <Copy size={13} />,
                label: t('mongo.client.copyCollName', '复制集合名'),
                onClick: async () => {
                    if (await copyText(collName)) toast.success(t('mongo.client.copiedCollName', '已复制集合名称'))
                },
            },
            { key: 'div-coll-1', divider: true },
            {
                key: 'drop-coll',
                icon: <Trash2 size={13} />,
                danger: true,
                label: t('mongo.client.dropColl', '删除集合'),
                onClick: () => onOpenObjModal('dropcoll', dbName, collName, collName),
            },
        ]
    }, [ctxMenu, onLoadCollections, onNewMql, onOpenCollection, onOpenExport, onOpenObjModal, onOpenUsers, onSelectDb, t])

    return (
        <aside className={m.sideTree}>
            <div className={m.sideHead}>
                <div className={m.sideTitle}>
                    <ClientIcon kind="mongo" size={16} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {session.host}:{session.port}
                    </span>
                </div>
                <Inline gap={2}>
                    <Tooltip content={t('mongo.client.newDb', '新建数据库')}>
                        <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => onOpenObjModal('createdb', '', '', '')} />
                    </Tooltip>
                    <Tooltip content={t('mongo.client.newMql', '新建 MQL 查询')}>
                        <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => onNewMql()} />
                    </Tooltip>
                    <Tooltip content={t('mongo.client.manageUsers', '用户与权限管理')}>
                        <Button size="sm" variant="ghost" icon={<Shield size={13} />} onClick={() => onOpenUsers()} />
                    </Tooltip>
                    <Tooltip content={t('mongo.client.refreshTree', '刷新数据库列表')}>
                        <Button size="sm" variant="ghost" icon={<RotateCw size={13} />} loading={loadingTree} onClick={onRefreshTree} />
                    </Tooltip>
                </Inline>
            </div>

            <ObjectSearch
                engine="mongo"
                serverId={session.id}
                current={currentDb}
                databases={databases}
                loadRemote={async (dbName, keyword, offset) => {
                    const list = collectionsMap[dbName] || (await API.mongoCollections(session.id, dbName)) || []
                    const kw = keyword.toLowerCase()
                    return list
                        .filter((c) => c.name.toLowerCase().includes(kw))
                        .slice(offset, offset + 101)
                        .map((c) => ({ schema: '', name: c.name, view: false }))
                }}
                open={(hit) => onOpenCollection(hit.database, hit.name)}
            >
            <div className={m.treeWrap}>
                <Tree
                    treeData={treeData}
                    expandedKeys={expandedKeys}
                    onExpand={(keys) => {
                        setExpandedKeys(keys)
                        keys.forEach((k) => {
                            if (k.startsWith('db_')) {
                                const dbName = k.replace('db_', '')
                                if (!collectionsMap[dbName]) void onLoadCollections(dbName)
                            }
                        })
                    }}
                    selectedKeys={selectedTreeKeys}
                    onSelect={async (_, info: any) => {
                        const raw = info?.node?.raw || info?.raw
                        if (!raw) return
                        const nodeKey = String(info.node?.key || '')
                        if (raw.type === 'coll') {
                            onOpenCollection(raw.db, raw.coll.name)
                        } else if (raw.type === 'db') {
                            const dbName = raw.dbName
                            onSelectDb(dbName)
                            const willExpand = !expandedKeys.includes(nodeKey)
                            if (willExpand && !collectionsMap[dbName]) await onLoadCollections(dbName)
                            setExpandedKeys((prev) =>
                                prev.includes(nodeKey) ? prev.filter((k) => k !== nodeKey) : [...prev, nodeKey]
                            )
                        }
                    }}
                    titleRender={(nodeData: any) => {
                        const raw = nodeData.raw
                        if (!raw) return <span>{nodeData.title}</span>

                        if (raw.type === 'db') {
                            const dbColls = collectionsMap[raw.dbName] || []
                            return (
                                <div
                                    className={m.nodeTitleWrap}
                                    title={raw.dbName}
                                    onContextMenu={(e) => {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        setCtxMenu({ open: true, x: e.clientX, y: e.clientY, kind: 'db', dbName: raw.dbName })
                                    }}
                                    onClick={async (e) => {
                                        e.stopPropagation()
                                        const dbKey = `db_${raw.dbName}`
                                        onSelectDb(raw.dbName)
                                        const willExpand = !expandedKeys.includes(dbKey)
                                        if (willExpand && !collectionsMap[raw.dbName]) await onLoadCollections(raw.dbName)
                                        setExpandedKeys((prev) =>
                                            prev.includes(dbKey) ? prev.filter((k) => k !== dbKey) : [...prev, dbKey]
                                        )
                                    }}
                                >
                                    <span className={m.nodeMain}>
                                        <Database size={13} color="#10b981" />
                                        <span className={m.nodeText} style={{ fontWeight: 600 }}>{raw.dbName}</span>
                                    </span>
                                    {dbColls.length > 0 && <span className={m.nodeMeta}>{dbColls.length}</span>}
                                </div>
                            )
                        }

                        if (raw.type === 'coll') {
                            const coll: MongoCollectionInfo = raw.coll
                            return (
                                <div
                                    className={m.nodeTitleWrap}
                                    title={coll.name}
                                    onContextMenu={(e) => {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        setCtxMenu({ open: true, x: e.clientX, y: e.clientY, kind: 'coll', dbName: raw.db, collName: coll.name })
                                    }}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        onOpenCollection(raw.db, coll.name)
                                    }}
                                >
                                    <span className={m.nodeMain}>
                                        <TableIcon size={13} color="var(--text-secondary)" />
                                        <span className={m.nodeText}>{coll.name}</span>
                                    </span>
                                    {coll.hasValidator && (
                                        <Tag tone="blue" style={{ fontSize: 10, padding: '0 3px', lineHeight: '14px', height: 14, margin: 0 }}>
                                            {t('mongo.client.validate', '校验')}
                                        </Tag>
                                    )}
                                </div>
                            )
                        }

                        return <span>{nodeData.title}</span>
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
                            left: Math.min(ctxMenu.x, window.innerWidth - 220),
                            top: Math.min(ctxMenu.y, window.innerHeight - 280),
                            zIndex: 1200,
                            minWidth: 180,
                            padding: 4,
                            borderRadius: 8,
                            background: 'var(--bg-1-solid, var(--bg-1))',
                            border: '1px solid var(--border)',
                            boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
                        }}
                    >
                        {menuItems.map((item) =>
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
