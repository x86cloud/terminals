import React, { useMemo, useState } from 'react'
import { Input, Button, Tag, Tooltip, Dropdown, App } from 'antd'
import type { MenuProps } from 'antd'
import { useTranslation } from 'react-i18next'
import Tree, { TreeNodeData, TreeDropInfo } from '@/components/common/Tree'
import {
    FolderPlus,
    Plus,
    Search,
    FileCode,
    ChevronsUpDown,
    Download,
    Upload,
    MoreHorizontal,
} from 'lucide-react'
import type { ConfirmState } from '@/components/Modal'
import ContextMenu, { closedMenu, MenuItem, MenuState } from '@/components/ContextMenu'
import { countApiItems, filterApiTree } from './apiTypes'
import type { SavedApiItem, ApiTreeNode } from './apiTypes'
import type { ApiState } from './useApi'
import { ApiFolderTitle, ApiItemTitle, MoveModalState, NameModalState } from './components/ApiTreeNodeItem'
import ApiTreeModals from './components/ApiTreeModals'
import a from './ApiTreeList.module.less'

interface Props {
    state: ApiState
}

export default function ApiTreeList({ state }: Props) {
    const { t } = useTranslation(['api', 'common'])
    const { message } = App.useApp()
    const {
        apiTree,
        currentApiId,
        loadSavedApi,
        createFolder,
        renameTreeNode,
        deleteTreeNode,
        duplicateApiItem,
        moveTreeNode,
        newBlankApi,
        showApiTree,
        setSaveModalOpen,
        setSaveModalMode,
        isModified,
        currentApiName,
        exportApis,
        importApis,
        apiTreeExpandedKeys,
        setApiTreeExpandedKeys,
    } = state

    const [keyword, setKeyword] = useState('')
    const [contextMenu, setContextMenu] = useState<MenuState>(closedMenu)
    const [nameModal, setNameModal] = useState<NameModalState>({
        open: false,
        title: '',
        type: 'folder',
        initialValue: '',
    })
    const [nameInputValue, setNameInputValue] = useState('')
    const [confirm, setConfirm] = useState<ConfirmState>({ open: false, title: '', message: '' })
    const [moveModal, setMoveModal] = useState<MoveModalState>({
        open: false,
        targetId: '',
        targetName: '',
        isFolder: false,
    })
    const [targetFolderSelect, setTargetFolderSelect] = useState<string>('__root__')

    const handleConfirmMove = () => {
        if (!moveModal.targetId) return
        const targetParent = targetFolderSelect === '__root__' ? '' : targetFolderSelect
        moveTreeNode(moveModal.targetId, targetParent, 0, false)
        if (targetParent) {
            setApiTreeExpandedKeys((prev) => Array.from(new Set([...prev, targetParent])))
        }
        message.success(t('api:tree.movedSuccess', { defaultValue: '已移动' }))
        setMoveModal({ open: false, targetId: '', targetName: '', isFolder: false })
    }

    const safeLoadApi = (item: SavedApiItem) => {
        if (!item || item.id === currentApiId) return
        if (isModified) {
            setConfirm({
                open: true,
                title: t('api:tree.unsavedSwitchTitle', { defaultValue: '未保存修改提示' }),
                danger: true,
                confirmText: t('api:tree.confirmAbandonSwitch', { defaultValue: '放弃修改并切换' }),
                cancelText: t('api:tree.stayOnCurrent', { defaultValue: '留在当前接口' }),
                message: t('api:tree.unsavedSwitchMsg', {
                    defaultValue: `当前接口「${currentApiName || '未命名'}」有未保存的修改，切换到「${item.name || '新接口'}」将丢失这些修改。确定要继续切换吗？`,
                    current: currentApiName || t('common:unnamed', { defaultValue: '未命名' }),
                    target: item.name || t('api:saveModal.newApiFallback', { defaultValue: '新接口' }),
                }),
                onConfirm: () => {
                    setConfirm({ open: false, title: '', message: '' })
                    loadSavedApi(item)
                },
            })
            return
        }
        loadSavedApi(item)
    }

    const safeNewBlankApi = () => {
        if (isModified) {
            setConfirm({
                open: true,
                title: t('api:tree.unsavedSwitchTitle', { defaultValue: '未保存修改提示' }),
                danger: true,
                confirmText: t('api:tree.confirmAbandonCreate', { defaultValue: '放弃修改并新建' }),
                cancelText: t('api:tree.stayOnCurrent', { defaultValue: '留在当前接口' }),
                message: t('api:tree.unsavedCreateMsg', {
                    defaultValue: `当前接口「${currentApiName || '未命名'}」有未保存的修改，新建接口将丢失这些修改。确定要继续新建吗？`,
                    current: currentApiName || t('common:unnamed', { defaultValue: '未命名' }),
                }),
                onConfirm: () => {
                    setConfirm({ open: false, title: '', message: '' })
                    newBlankApi()
                    setSaveModalMode('saveAs')
                    setSaveModalOpen(true)
                },
            })
            return
        }
        newBlankApi()
        setSaveModalMode('saveAs')
        setSaveModalOpen(true)
    }

    const { filtered: filteredTree, matchedKeys } = useMemo(
        () => filterApiTree(apiTree || [], keyword),
        [apiTree, keyword]
    )

    const effectiveExpandedKeys = useMemo(() => {
        if (keyword.trim()) {
            return Array.from(new Set([...apiTreeExpandedKeys, ...matchedKeys]))
        }
        return apiTreeExpandedKeys
    }, [keyword, apiTreeExpandedKeys, matchedKeys])

    const totalApiCount = useMemo(() => countApiItems(apiTree || []), [apiTree])

    const toggleExpandAll = () => {
        if (apiTreeExpandedKeys.length > 0) {
            setApiTreeExpandedKeys([])
            return
        }
        const allFolderIds: string[] = []
        const collect = (nodes: ApiTreeNode[]) => {
            if (!Array.isArray(nodes)) return
            for (const node of nodes) {
                if (node && node.isFolder) {
                    allFolderIds.push(node.id)
                    if (node.children) collect(node.children)
                }
            }
        }
        collect(apiTree || [])
        setApiTreeExpandedKeys(allFolderIds)
    }

    const nodeCallbacks = {
        onSafeNewBlankApi: safeNewBlankApi,
        onOpenNameModal: (modal: NameModalState, inputVal: string) => {
            setNameInputValue(inputVal)
            setNameModal(modal)
        },
        onOpenMoveModal: (modal: MoveModalState) => {
            setTargetFolderSelect('__root__')
            setMoveModal(modal)
        },
        onOpenConfirm: setConfirm,
        onCloseConfirm: () => setConfirm({ open: false, title: '', message: '' }),
        onDeleteNode: deleteTreeNode,
        onDuplicateApi: duplicateApiItem,
        onContextMenu: setContextMenu,
        onCopy: state.copy,
        onCopiedCurl: () => message.success(t('api:tree.copiedCurl', { defaultValue: '已复制 cURL 到剪贴板' })),
    }

    const treeData = useMemo(() => {
        const convertNodes = (nodes: ApiTreeNode[]): TreeNodeData[] => {
            if (!Array.isArray(nodes)) return []
            return nodes.filter(Boolean).map((node) => {
                if (node.isFolder) {
                    return {
                        key: node.id,
                        title: node.name || t('api:tree.unnamedFolder', { defaultValue: '未命名分组' }),
                        raw: node,
                        rawNode: node,
                        isLeaf: false,
                        children: convertNodes(node.children || []),
                    }
                }
                return {
                    key: node.id,
                    title: node.name || t('api:tree.unnamedApi', { defaultValue: '未命名接口' }),
                    raw: node,
                    rawNode: node,
                    isLeaf: true,
                }
            })
        }
        return convertNodes(filteredTree)
    }, [filteredTree, t])

    const handleSelect = (_: any[], info: any) => {
        if (!info || !info.node) return
        const key = String(info.node.key)
        const raw = info.node.rawNode || info.node.raw
        if (raw && raw.isFolder) {
            setApiTreeExpandedKeys((prev) =>
                prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
            )
        } else if (raw && !raw.isFolder) {
            safeLoadApi(raw as SavedApiItem)
        }
    }

    const handleDrop = (info: TreeDropInfo) => {
        if (!info || !info.node || !info.dragNode) return
        const dropKey = String(info.node.key)
        const dragKey = String(info.dragNode.key)
        if (dropKey === dragKey) return
        moveTreeNode(dragKey, dropKey, info.dropPosition, info.dropToGap)
        if (!info.dropToGap) {
            setApiTreeExpandedKeys((prev) => Array.from(new Set([...prev, dropKey])))
        }
    }

    const handleSaveNameModal = () => {
        const val = nameInputValue.trim()
        if (!val) {
            message.warning(t('api:tree.nameRequired', { defaultValue: '名称不能为空' }))
            return
        }
        if (nameModal.type === 'folder') {
            createFolder(val, nameModal.parentId)
        } else if (nameModal.type === 'rename' && nameModal.id) {
            renameTreeNode(nameModal.id, val)
        }
        setNameModal({ open: false, title: '', type: 'folder', initialValue: '' })
    }

    const handleExport = async () => {
        try {
            const savedPath = await exportApis()
            if (savedPath) {
                message.success(t('api:tree.exportSuccess', { path: savedPath, defaultValue: `接口列表已成功导出至：${savedPath}` }))
            }
        } catch (e: any) {
            message.error(t('api:tree.exportFail', { error: e.message || String(e), defaultValue: `导出失败: ${e.message || String(e)}` }))
        }
    }

    const handleImport = async () => {
        try {
            const res = await importApis()
            if (res) {
                message.success(t('api:tree.importSuccess', { count: res.count, defaultValue: `成功导入 ${res.count} 个节点并自动同步至本地文件` }))
            }
        } catch (e: any) {
            message.error(t('api:tree.importFail', { error: e.message || String(e), defaultValue: `导入失败: ${e.message || String(e)}` }))
        }
    }

    if (!showApiTree) return null

    const openNewRootFolder = () => {
        setNameInputValue('')
        setNameModal({
            open: true,
            title: t('api:tree.newFolder', { defaultValue: '新建分组' }),
            type: 'folder',
            parentId: null,
            initialValue: '',
        })
    }

    const toggleExpandLabel = apiTreeExpandedKeys.length > 0
        ? t('api:tree.collapseAll', { defaultValue: '收起全部' })
        : t('api:tree.expandAll', { defaultValue: '展开全部' })

    const moreMenuItems: MenuProps['items'] = [
        { key: 'new-folder', icon: <FolderPlus size={14} />, label: t('api:tree.newFolder', { defaultValue: '新建分组' }), onClick: openNewRootFolder },
        { type: 'divider' },
        { key: 'toggle-expand', icon: <ChevronsUpDown size={14} />, label: toggleExpandLabel, onClick: toggleExpandAll },
        { type: 'divider' },
        { key: 'import-apis', icon: <Upload size={14} />, label: t('api:tree.importJson', { defaultValue: '导入接口 JSON' }), onClick: handleImport },
        { key: 'export-apis', icon: <Download size={14} />, label: t('api:tree.exportJson', { defaultValue: '导出接口 JSON' }), onClick: handleExport },
    ]

    const handleBlankContextMenu = (e: React.MouseEvent) => {
        e.preventDefault()
        const items: MenuItem[] = [
            { key: 'new-api', icon: <Plus size={14} />, label: t('api:tree.newApi', { defaultValue: '新建接口' }), onClick: safeNewBlankApi },
            { key: 'new-folder', icon: <FolderPlus size={14} />, label: t('api:tree.newFolder', { defaultValue: '新建分组' }), onClick: openNewRootFolder },
            { key: 'd1', label: '', divider: true },
            { key: 'toggle-expand', icon: <ChevronsUpDown size={14} />, label: toggleExpandLabel, onClick: toggleExpandAll },
            { key: 'd2', label: '', divider: true },
            { key: 'import-apis', icon: <Upload size={14} />, label: t('api:tree.importJson', { defaultValue: '导入接口 JSON' }), onClick: handleImport },
            { key: 'export-apis', icon: <Download size={14} />, label: t('api:tree.exportJson', { defaultValue: '导出接口 JSON' }), onClick: handleExport },
        ]
        setContextMenu({ open: true, x: e.clientX, y: e.clientY, items })
    }

    return (
        <aside className={a.treePanel}>
            <div className={a.treeHead}>
                <span className={a.treeTitle}>{t('api:tree.apiList', { defaultValue: '接口列表' })}</span>
                <Tag color="geekblue" style={{ fontSize: 11, fontWeight: 700, borderRadius: 10, padding: '0 7px', height: 20, lineHeight: '18px', flexShrink: 0 }}>
                    {totalApiCount}
                </Tag>
                <div className={a.headActions}>
                    <Tooltip title={t('api:tree.newApi', { defaultValue: '新建接口' })}>
                        <Button type="text" className={a.headBtn} icon={<Plus size={15} />} onClick={safeNewBlankApi} />
                    </Tooltip>
                    <Dropdown menu={{ items: moreMenuItems }} trigger={['click']} placement="bottomRight">
                        <Tooltip title={t('api:tree.moreActions', { defaultValue: '更多操作' })}>
                            <Button type="text" className={a.headBtn} icon={<MoreHorizontal size={15} />} />
                        </Tooltip>
                    </Dropdown>
                </div>
            </div>

            <div className={a.searchBar}>
                <Input
                    style={{ flex: 1, height: 34, fontSize: 13 }}
                    placeholder={t('api:tree.searchPlaceholder', { defaultValue: '搜索接口名称 / URL / 方法...' })}
                    value={keyword}
                    allowClear
                    prefix={<Search size={14} style={{ color: 'var(--text-faint)' }} />}
                    onChange={(e) => setKeyword(e.target.value)}
                />
            </div>

            <div className={a.treeContent} onContextMenu={handleBlankContextMenu}>
                {treeData.length === 0 ? (
                    <div className={a.emptyTree}>
                        <FileCode size={36} style={{ opacity: 0.4 }} />
                        <span>{keyword ? t('api:tree.noMatchingApis', { defaultValue: '未找到匹配的接口' }) : t('api:tree.noSavedApis', { defaultValue: '暂无保存的接口' })}</span>
                        {!keyword && (
                            <Button type="primary" style={{ height: 32, marginTop: 4 }} icon={<Plus size={14} />} onClick={safeNewBlankApi}>
                                {t('api:tree.newApi', { defaultValue: '新建接口' })}
                            </Button>
                        )}
                    </div>
                ) : (
                    <Tree
                        draggable
                        treeData={treeData}
                        selectedKeys={currentApiId ? [currentApiId] : []}
                        expandedKeys={effectiveExpandedKeys}
                        onExpand={(keys) => setApiTreeExpandedKeys(keys)}
                        onSelect={handleSelect}
                        onDrop={handleDrop}
                        titleRender={(nodeData: TreeNodeData) => {
                            const raw = nodeData.rawNode || nodeData.raw
                            if (!raw) return <span>{nodeData.title}</span>
                            return (
                                <div style={{ width: '100%', minWidth: 0 }}>
                                    {raw.isFolder ? (
                                        <ApiFolderTitle folder={raw} callbacks={nodeCallbacks} />
                                    ) : (
                                        <ApiItemTitle item={raw} isActive={currentApiId === raw.id} callbacks={nodeCallbacks} />
                                    )}
                                </div>
                            )
                        }}
                    />
                )}
            </div>

            <ApiTreeModals
                apiTree={apiTree}
                nameModal={nameModal}
                nameInputValue={nameInputValue}
                onNameInputChange={setNameInputValue}
                onSaveNameModal={handleSaveNameModal}
                onCancelNameModal={() => setNameModal({ open: false, title: '', type: 'folder', initialValue: '' })}
                moveModal={moveModal}
                targetFolderSelect={targetFolderSelect}
                onTargetFolderChange={setTargetFolderSelect}
                onConfirmMove={handleConfirmMove}
                onCancelMoveModal={() => setMoveModal({ open: false, targetId: '', targetName: '', isFolder: false })}
                confirm={confirm}
                onCancelConfirm={() => setConfirm({ open: false, title: '', message: '' })}
            />

            <ContextMenu state={contextMenu} onClose={() => setContextMenu(closedMenu)} />
        </aside>
    )
}
