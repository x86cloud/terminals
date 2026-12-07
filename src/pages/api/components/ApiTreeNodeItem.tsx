import React from 'react'
import { Tag, type TagTone } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { Folder, FolderPlus, Plus, Edit2, Copy, Trash2, FileCode } from 'lucide-react'
import type { MenuItem, MenuState } from '@/components/ContextMenu'
import { buildCurlCommand, countApiItems } from '../apiTypes'
import type { ApiFolderNode, SavedApiItem } from '../apiTypes'
import a from '../ApiTreeList.module.less'

export const METHOD_COLORS: Record<string, TagTone> = {
    GET: 'green',
    POST: 'orange',
    PUT: 'blue',
    DELETE: 'red',
    PATCH: 'purple',
    HEAD: 'cyan',
    OPTIONS: 'default',
    WS: 'primary',
}

export interface NameModalState {
    open: boolean
    title: string
    type: 'folder' | 'rename'
    id?: string
    parentId?: string | null
    initialValue: string
}

export interface MoveModalState {
    open: boolean
    targetId: string
    targetName: string
    isFolder: boolean
}

export interface ConfirmActionState {
    open: boolean
    title: string
    message: string
    danger?: boolean
    confirmText?: string
    cancelText?: string
    onConfirm?: () => void
}

interface CommonCallbacks {
    onSafeNewBlankApi: () => void
    onOpenNameModal: (modal: NameModalState, inputVal: string) => void
    onOpenMoveModal: (modal: MoveModalState) => void
    onOpenConfirm: (state: ConfirmActionState) => void
    onCloseConfirm: () => void
    onDeleteNode: (id: string) => void
    onDuplicateApi: (id: string) => void
    onContextMenu: (state: MenuState) => void
    onCopy: (text: string) => void
    onCopiedCurl: () => void
}

export function ApiFolderTitle({
    folder,
    callbacks,
}: {
    folder: ApiFolderNode
    callbacks: CommonCallbacks
}) {
    const { t } = useTranslation(['api', 'common'])
    const itemCount = countApiItems(folder.children || [])
    const unnamedFolder = t('api:tree.unnamedFolder', { defaultValue: '未命名分组' })

    const handleContextMenu = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        const items: MenuItem[] = [
            {
                key: 'new-api',
                icon: <Plus size={14} />,
                label: t('api:tree.newApi', { defaultValue: '新建接口' }),
                onClick: callbacks.onSafeNewBlankApi,
            },
            {
                key: 'new-subfolder',
                icon: <FolderPlus size={14} />,
                label: t('api:tree.newSubFolder', { defaultValue: '新建子分组' }),
                onClick: () => {
                    callbacks.onOpenNameModal(
                        {
                            open: true,
                            title: t('api:tree.newFolderUnder', {
                                defaultValue: `在「${folder.name}」下新建分组`,
                                name: folder.name,
                            }),
                            type: 'folder',
                            parentId: folder.id,
                            initialValue: '',
                        },
                        ''
                    )
                },
            },
            { key: 'd1', label: '', divider: true },
            {
                key: 'rename',
                icon: <Edit2 size={14} />,
                label: t('api:tree.rename', { defaultValue: '重命名' }),
                onClick: () => {
                    callbacks.onOpenNameModal(
                        {
                            open: true,
                            title: t('api:tree.renameFolder', { defaultValue: '重命名分组' }),
                            type: 'rename',
                            id: folder.id,
                            initialValue: folder.name || '',
                        },
                        folder.name || ''
                    )
                },
            },
            {
                key: 'move',
                icon: <Folder size={14} />,
                label: t('api:tree.moveToFolder', { defaultValue: '移动到分组…' }),
                onClick: () => {
                    callbacks.onOpenMoveModal({
                        open: true,
                        targetId: folder.id,
                        targetName: folder.name || unnamedFolder,
                        isFolder: true,
                    })
                },
            },
            {
                key: 'delete',
                icon: <Trash2 size={14} />,
                danger: true,
                label: t('api:tree.deleteFolder', { defaultValue: '删除分组' }),
                onClick: () => {
                    callbacks.onOpenConfirm({
                        open: true,
                        title: t('api:tree.deleteFolder', { defaultValue: '删除分组' }),
                        danger: true,
                        message: t('api:tree.deleteFolderMsg', {
                            defaultValue: `确定要删除分组「${folder.name || '分组'}」及其下的所有接口吗？`,
                            name: folder.name || t('api:types.defaultFolder', { defaultValue: '分组' }),
                        }),
                        onConfirm: () => {
                            callbacks.onCloseConfirm()
                            callbacks.onDeleteNode(folder.id)
                        },
                    })
                },
            },
        ]
        callbacks.onContextMenu({ open: true, x: e.clientX, y: e.clientY, items })
    }

    return (
        <div
            className={a.nodeTitleWrap}
            onContextMenu={handleContextMenu}
            onDoubleClick={(e) => {
                e.stopPropagation()
                callbacks.onOpenNameModal(
                    {
                        open: true,
                        title: t('api:tree.renameFolder', { defaultValue: '重命名分组' }),
                        type: 'rename',
                        id: folder.id,
                        initialValue: folder.name || '',
                    },
                    folder.name || ''
                )
            }}
        >
            <div className={a.nodeMain}>
                <Folder size={15} style={{ color: '#faad14', flexShrink: 0 }} />
                <span className={a.nodeText} title={folder.name || unnamedFolder}>
                    {folder.name || unnamedFolder}
                </span>
                <Tag
                    style={{
                        fontSize: 11,
                        padding: '0 6px',
                        marginInlineEnd: 0,
                        lineHeight: '18px',
                        height: 20,
                        borderRadius: 10,
                    }}
                >
                    {itemCount}
                </Tag>
            </div>
        </div>
    )
}

export function ApiItemTitle({
    item,
    isActive,
    callbacks,
}: {
    item: SavedApiItem
    isActive: boolean
    callbacks: CommonCallbacks
}) {
    const { t } = useTranslation(['api', 'common'])
    const isWs = item.mode === 'ws' || item.method === ('WS' as any)
    const methodTag = isWs ? 'WS' : item.method || 'GET'
    const color: TagTone = isWs ? 'primary' : METHOD_COLORS[methodTag] || 'default'
    const unnamedApi = t('api:tree.unnamedApi', { defaultValue: '未命名接口' })

    const handleContextMenu = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        const items: MenuItem[] = [
            {
                key: 'copy-curl',
                icon: <Copy size={14} />,
                label: t('api:tree.copyCurl', { defaultValue: '复制为 cURL 命令' }),
                onClick: () => {
                    const cmd = buildCurlCommand(item)
                    navigator.clipboard
                        .writeText(cmd)
                        .then(() => callbacks.onCopiedCurl())
                        .catch(() => callbacks.onCopy(cmd))
                },
            },
            {
                key: 'rename',
                icon: <Edit2 size={14} />,
                label: t('api:tree.rename', { defaultValue: '重命名' }),
                onClick: () => {
                    callbacks.onOpenNameModal(
                        {
                            open: true,
                            title: t('api:tree.renameApi', { defaultValue: '重命名接口' }),
                            type: 'rename',
                            id: item.id,
                            initialValue: item.name || '',
                        },
                        item.name || ''
                    )
                },
            },
            {
                key: 'duplicate',
                icon: <FileCode size={14} />,
                label: t('api:tree.duplicate', { defaultValue: '创建副本' }),
                onClick: () => callbacks.onDuplicateApi(item.id),
            },
            {
                key: 'move',
                icon: <Folder size={14} />,
                label: t('api:tree.moveToFolder', { defaultValue: '移动到分组…' }),
                onClick: () => {
                    callbacks.onOpenMoveModal({
                        open: true,
                        targetId: item.id,
                        targetName: item.name || unnamedApi,
                        isFolder: false,
                    })
                },
            },
            { key: 'd1', label: '', divider: true },
            {
                key: 'delete',
                icon: <Trash2 size={14} />,
                danger: true,
                label: t('api:tree.deleteApi', { defaultValue: '删除接口' }),
                onClick: () => {
                    callbacks.onOpenConfirm({
                        open: true,
                        title: t('api:tree.deleteApi', { defaultValue: '删除接口' }),
                        danger: true,
                        message: t('api:tree.deleteApiMsg', {
                            name: item.name || t('api:tree.unnamedApi', { defaultValue: '接口' }),
                            defaultValue: `确定要删除接口「${item.name || '接口'}」吗？`,
                        }),
                        onConfirm: () => {
                            callbacks.onCloseConfirm()
                            callbacks.onDeleteNode(item.id)
                        },
                    })
                },
            },
        ]
        callbacks.onContextMenu({ open: true, x: e.clientX, y: e.clientY, items })
    }

    return (
        <div
            className={a.nodeTitleWrap}
            onContextMenu={handleContextMenu}
            onDoubleClick={(e) => {
                e.stopPropagation()
                callbacks.onOpenNameModal(
                    {
                        open: true,
                        title: t('api:tree.renameApi', { defaultValue: '重命名接口' }),
                        type: 'rename',
                        id: item.id,
                        initialValue: item.name || '',
                    },
                    item.name || ''
                )
            }}
        >
            <div
                className={a.nodeMain}
                title={`${item.name || unnamedApi}\n${item.url || t('api:tree.noUrl', { defaultValue: '未填地址' })}`}
            >
                <Tag
                    tone={color}
                    style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '0 6px',
                        marginInlineEnd: 0,
                        lineHeight: '20px',
                        height: 20,
                        borderRadius: 3,
                        flexShrink: 0,
                    }}
                >
                    {methodTag}
                </Tag>
                <span className={`${a.nodeText} ${isActive ? a.nodeActive : ''}`}>
                    {item.name || unnamedApi}
                </span>
            </div>
        </div>
    )
}
