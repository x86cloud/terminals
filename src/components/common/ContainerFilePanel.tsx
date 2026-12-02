import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App, Button, Input, Spin, Tooltip } from 'antd'
import { useTranslation } from 'react-i18next'
import {
    ChevronUp,
    Download,
    Eye,
    EyeOff,
    File as FileIcon,
    FilePlus,
    FileText,
    Folder,
    FolderOpen,
    FolderPlus,
    Home,
    Link as LinkIcon,
    Pencil,
    RotateCw,
    Search,
    Trash2,
    Upload,
} from 'lucide-react'
import { API } from '@/api'
import type { ContainerFileEntry } from '@/types'
import type { ContainerExecTarget } from '@/components/common/ContainerTerminalModal'
import ContextMenu, { closedMenu, MenuItem, MenuState } from '@/components/ContextMenu'
import { ConfirmModal, ConfirmState, PromptModal, PromptState } from '@/components/Modal'
import FileEditorModal from '@/pages/ssh/file/FileEditorModal'
import { bytesToBase64, copyText, errorMessage, formatSize, joinRemote, parentRemote } from '@/utils'
import s from './ContainerFilePanel.module.less'

interface Props {
    open: boolean
    target: ContainerExecTarget
}

const emptyPrompt: PromptState = { open: false, title: '', value: '' }
const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }

function createContainerFileOps(target: ContainerExecTarget) {
    if (target.type === 'docker') {
        const cid = target.containerId || ''
        return {
            list: (path: string) => API.dockerListContainerFiles(target.serverId, cid, path),
            read: (path: string) => API.dockerReadContainerFile(target.serverId, cid, path),
            write: (path: string, content: string) =>
                API.dockerWriteContainerFile(target.serverId, cid, path, content),
            uploadPicker: (dir: string) =>
                API.dockerUploadContainerFiles(target.serverId, cid, dir),
            uploadData: (path: string, b64: string) =>
                API.dockerUploadContainerData(target.serverId, cid, path, b64),
            download: (path: string) => API.dockerDownloadContainerFile(target.serverId, cid, path),
            mkdir: (path: string) => API.dockerMkdirContainer(target.serverId, cid, path),
            createFile: (path: string) => API.dockerCreateContainerFile(target.serverId, cid, path),
            rename: (oldP: string, newP: string) =>
                API.dockerRenameContainerPath(target.serverId, cid, oldP, newP),
            remove: (paths: string[]) =>
                API.dockerRemoveContainerPaths(target.serverId, cid, paths),
        }
    }
    const ns = target.namespace || 'default'
    const pod = target.podName || ''
    const c = target.containerName || ''
    return {
        list: (path: string) => API.k8sListContainerFiles(target.serverId, ns, pod, c, path),
        read: (path: string) => API.k8sReadContainerFile(target.serverId, ns, pod, c, path),
        write: (path: string, content: string) =>
            API.k8sWriteContainerFile(target.serverId, ns, pod, c, path, content),
        uploadPicker: (dir: string) =>
            API.k8sUploadContainerFiles(target.serverId, ns, pod, c, dir),
        uploadData: (path: string, b64: string) =>
            API.k8sUploadContainerData(target.serverId, ns, pod, c, path, b64),
        download: (path: string) =>
            API.k8sDownloadContainerFile(target.serverId, ns, pod, c, path),
        mkdir: (path: string) => API.k8sMkdirContainer(target.serverId, ns, pod, c, path),
        createFile: (path: string) =>
            API.k8sCreateContainerFile(target.serverId, ns, pod, c, path),
        rename: (oldP: string, newP: string) =>
            API.k8sRenameContainerPath(target.serverId, ns, pod, c, oldP, newP),
        remove: (paths: string[]) =>
            API.k8sRemoveContainerPaths(target.serverId, ns, pod, c, paths),
    }
}

export default function ContainerFilePanel({ open, target }: Props) {
    const { t } = useTranslation(['file', 'common'])
    const { message } = App.useApp()

    const [path, setPath] = useState('/')
    const [pathInput, setPathInput] = useState('/')
    const [entries, setEntries] = useState<ContainerFileEntry[]>([])
    const [loading, setLoading] = useState(false)
    const [busy, setBusy] = useState(false)
    const [filter, setFilter] = useState('')
    const [showHidden, setShowHidden] = useState(false)
    const [selectedPath, setSelectedPath] = useState('')
    const [dragOver, setDragOver] = useState(false)
    const [menu, setMenu] = useState<MenuState>(closedMenu)
    const [prompt, setPrompt] = useState<PromptState>(emptyPrompt)
    const [confirm, setConfirm] = useState<ConfirmState>(emptyConfirm)
    const [editFilePath, setEditFilePath] = useState('')

    const pathRef = useRef(path)
    pathRef.current = path
    const loadSeqRef = useRef(0)

    const targetKey = `${target.type}:${target.serverId}:${target.containerId || ''}:${target.namespace || ''}:${target.podName || ''}:${target.containerName || ''}`
    const ops = useMemo(() => createContainerFileOps(target), [targetKey])

    const loadDir = useCallback(
        async (targetPath = pathRef.current) => {
            const seq = ++loadSeqRef.current
            setLoading(true)
            try {
                const res = await ops.list(targetPath || '/')
                if (seq !== loadSeqRef.current) return
                setPath(res.path)
                setPathInput(res.path)
                setEntries(res.entries || [])
                setSelectedPath('')
            } catch (err) {
                if (seq !== loadSeqRef.current) return
                message.error(errorMessage(err))
            } finally {
                if (seq === loadSeqRef.current) {
                    setLoading(false)
                }
            }
        },
        [ops, message]
    )

    useEffect(() => {
        if (!open) return
        setPath('/')
        setPathInput('/')
        setFilter('')
        void loadDir('/')
    }, [open, targetKey, loadDir])

    const visibleEntries = useMemo(() => {
        const kw = filter.trim().toLowerCase()
        return entries.filter((e) => {
            if (!showHidden && e.name.startsWith('.')) return false
            if (kw && !e.name.toLowerCase().includes(kw)) return false
            return true
        })
    }, [entries, showHidden, filter])

    const handleDownload = useCallback(
        async (entry: ContainerFileEntry) => {
            if (entry.isDir) return
            setBusy(true)
            try {
                const saved = await ops.download(entry.path)
                if (saved) {
                    message.success(t('common:savedTo', { path: saved, defaultValue: `已保存至 ${saved}` }))
                }
            } catch (err) {
                message.error(errorMessage(err))
            } finally {
                setBusy(false)
            }
        },
        [ops, message, t]
    )

    const handleUploadPicker = useCallback(async () => {
        setBusy(true)
        try {
            const count = await ops.uploadPicker(pathRef.current)
            if (count > 0) {
                message.success(
                    t('common:uploadSuccessCount', { count, defaultValue: `已上传 ${count} 个文件` })
                )
                void loadDir(pathRef.current)
            }
        } catch (err) {
            message.error(errorMessage(err))
        } finally {
            setBusy(false)
        }
    }, [ops, loadDir, message, t])

    const handleDropFiles = useCallback(
        async (e: React.DragEvent<HTMLDivElement>) => {
            e.preventDefault()
            e.stopPropagation()
            setDragOver(false)
            const files = Array.from(e.dataTransfer?.files || [])
            if (files.length === 0) return

            setBusy(true)
            let okCount = 0
            try {
                for (const file of files) {
                    const buf = await file.arrayBuffer()
                    const b64 = bytesToBase64(buf)
                    const remotePath = joinRemote(pathRef.current, file.name)
                    await ops.uploadData(remotePath, b64)
                    okCount += 1
                }
                if (okCount > 0) {
                    message.success(
                        t('common:uploadSuccessCount', {
                            count: okCount,
                            defaultValue: `已上传 ${okCount} 个文件`,
                        })
                    )
                    void loadDir(pathRef.current)
                }
            } catch (err) {
                message.error(errorMessage(err))
            } finally {
                setBusy(false)
            }
        },
        [ops, loadDir, message, t]
    )

    const handleCreateFolder = () => {
        setPrompt({
            open: true,
            title: t('file:newFolder', '新建文件夹'),
            label: t('file:enterFolderName', '输入文件夹名称'),
            value: '',
            onConfirm: async (name) => {
                const clean = name.trim()
                if (!clean) return
                setPrompt(emptyPrompt)
                try {
                    await ops.mkdir(joinRemote(pathRef.current, clean))
                    void loadDir(pathRef.current)
                } catch (err) {
                    message.error(errorMessage(err))
                }
            },
        })
    }

    const handleCreateFile = () => {
        setPrompt({
            open: true,
            title: t('file:newFile', '新建文件'),
            label: t('file:enterFileName', '输入文件名'),
            value: '',
            onConfirm: async (name) => {
                const clean = name.trim()
                if (!clean) return
                setPrompt(emptyPrompt)
                const full = joinRemote(pathRef.current, clean)
                try {
                    await ops.createFile(full)
                    await loadDir(pathRef.current)
                    setEditFilePath(full)
                } catch (err) {
                    message.error(errorMessage(err))
                }
            },
        })
    }

    const handleRename = (entry: ContainerFileEntry) => {
        setPrompt({
            open: true,
            title: t('common:rename', '重命名'),
            value: entry.name,
            onConfirm: async (newName) => {
                const clean = newName.trim()
                if (!clean || clean === entry.name) {
                    setPrompt(emptyPrompt)
                    return
                }
                setPrompt(emptyPrompt)
                try {
                    await ops.rename(entry.path, joinRemote(pathRef.current, clean))
                    void loadDir(pathRef.current)
                } catch (err) {
                    message.error(errorMessage(err))
                }
            },
        })
    }

    const handleDelete = (entry: ContainerFileEntry) => {
        setConfirm({
            open: true,
            title: t('common:confirmDelete', '确认删除'),
            message: t('common:confirmDeleteName', {
                name: entry.name,
                defaultValue: `确定要删除 ${entry.name} 吗？此操作不可恢复。`,
            }),
            danger: true,
            onConfirm: async () => {
                setConfirm(emptyConfirm)
                try {
                    await ops.remove([entry.path])
                    void loadDir(pathRef.current)
                } catch (err) {
                    message.error(errorMessage(err))
                }
            },
        })
    }

    const openContextMenu = (e: React.MouseEvent, entry: ContainerFileEntry) => {
        e.preventDefault()
        e.stopPropagation()
        setSelectedPath(entry.path)
        const items: MenuItem[] = []
        if (entry.isDir) {
            items.push({
                key: 'open',
                label: t('common:open', '打开'),
                icon: <FolderOpen size={13} />,
                onClick: () => void loadDir(entry.path),
            })
        } else {
            items.push({
                key: 'edit',
                label: t('common:edit', '编辑'),
                icon: <FileText size={13} />,
                onClick: () => setEditFilePath(entry.path),
            })
            items.push({
                key: 'download',
                label: t('common:download', '下载'),
                icon: <Download size={13} />,
                onClick: () => void handleDownload(entry),
            })
        }
        items.push({ key: 'sep1', label: '', divider: true })
        items.push({
            key: 'rename',
            label: t('common:rename', '重命名'),
            icon: <Pencil size={13} />,
            onClick: () => handleRename(entry),
        })
        items.push({
            key: 'copyPath',
            label: t('common:copyPath', '复制路径'),
            icon: <LinkIcon size={13} />,
            onClick: () => void copyText(entry.path),
        })
        items.push({ key: 'sep2', label: '', divider: true })
        items.push({
            key: 'delete',
            label: t('common:delete', '删除'),
            icon: <Trash2 size={13} />,
            danger: true,
            onClick: () => handleDelete(entry),
        })
        setMenu({ open: true, x: e.clientX, y: e.clientY, items })
    }

    const handleCloseEditor = useCallback(() => setEditFilePath(''), [])

    return (
        <div
            className={s.panel}
            onDragOver={(e) => {
                e.preventDefault()
                if (!dragOver) setDragOver(true)
            }}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOver(false)
                }
            }}
            onDrop={(e) => void handleDropFiles(e)}
        >
            <div className={s.header}>
                <div className={s.headerTitle}>
                    <FolderOpen size={14} color="var(--accent)" />
                    <span>{t('common:containerFiles', '容器文件')}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <Tooltip title={t('file:newFile', '新建文件')}>
                        <Button size="small" type="text" icon={<FilePlus size={13} />} onClick={handleCreateFile} />
                    </Tooltip>
                    <Tooltip title={t('file:newFolder', '新建文件夹')}>
                        <Button size="small" type="text" icon={<FolderPlus size={13} />} onClick={handleCreateFolder} />
                    </Tooltip>
                    <Tooltip title={t('common:upload', '上传文件')}>
                        <Button
                            size="small"
                            type="text"
                            loading={busy}
                            icon={<Upload size={13} />}
                            onClick={() => void handleUploadPicker()}
                        />
                    </Tooltip>
                    <Tooltip title={showHidden ? t('file:hideHidden', '隐藏点文件') : t('file:showHidden', '显示隐藏文件')}>
                        <Button
                            size="small"
                            type="text"
                            icon={showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                            onClick={() => setShowHidden((v) => !v)}
                        />
                    </Tooltip>
                </div>
            </div>

            <div className={s.toolbar}>
                <Tooltip title={t('file:parentDir', '上级目录')}>
                    <Button
                        size="small"
                        icon={<ChevronUp size={13} />}
                        disabled={path === '/'}
                        onClick={() => void loadDir(parentRemote(path))}
                    />
                </Tooltip>
                <Tooltip title={t('file:rootDir', '根目录')}>
                    <Button size="small" icon={<Home size={13} />} onClick={() => void loadDir('/')} />
                </Tooltip>
                <Input
                    size="small"
                    value={pathInput}
                    onChange={(e) => setPathInput(e.target.value)}
                    onPressEnter={() => void loadDir(pathInput || '/')}
                    style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 12 }}
                />
                <Tooltip title={t('common:refresh', '刷新')}>
                    <Button
                        size="small"
                        icon={<RotateCw size={12} />}
                        loading={loading}
                        onClick={() => void loadDir(path)}
                    />
                </Tooltip>
            </div>

            <div className={s.searchRow}>
                <Input
                    size="small"
                    allowClear
                    prefix={<Search size={12} style={{ color: 'var(--text-faint)' }} />}
                    placeholder={t('common:filterPlaceholder', '过滤文件名...')}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                />
            </div>

            <div className={s.listWrap}>
                <Spin spinning={loading} size="small">
                    {visibleEntries.length === 0 ? (
                        <div className={s.emptyState}>
                            <Folder size={28} style={{ opacity: 0.4 }} />
                            <span>{loading ? t('common:loading', '加载中...') : t('file:emptyDir', '空目录')}</span>
                        </div>
                    ) : (
                        visibleEntries.map((entry) => (
                            <div
                                key={entry.path}
                                className={`${s.row} ${selectedPath === entry.path ? s.selected : ''}`}
                                onClick={() => setSelectedPath(entry.path)}
                                onDoubleClick={() => {
                                    if (entry.isDir) {
                                        void loadDir(entry.path)
                                    } else {
                                        setEditFilePath(entry.path)
                                    }
                                }}
                                onContextMenu={(e) => openContextMenu(e, entry)}
                            >
                                <div className={s.rowMain}>
                                    {entry.isDir ? (
                                        <Folder size={14} color="#e5a93c" style={{ flexShrink: 0 }} />
                                    ) : entry.isSymlink ? (
                                        <LinkIcon size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
                                    ) : (
                                        <FileIcon size={13} color="var(--text-dim)" style={{ flexShrink: 0 }} />
                                    )}
                                    <span className={s.rowName} title={entry.path}>
                                        {entry.name}
                                    </span>
                                    {entry.isSymlink && entry.linkTarget && (
                                        <span className={s.rowLink}>→ {entry.linkTarget}</span>
                                    )}
                                </div>
                                <div className={s.rowMeta}>
                                    <div className={s.rowActions} onClick={(e) => e.stopPropagation()}>
                                        {!entry.isDir && (
                                            <>
                                                <Tooltip title={t('common:edit', '编辑')}>
                                                    <button
                                                        type="button"
                                                        className={s.iconBtn}
                                                        onClick={() => setEditFilePath(entry.path)}
                                                    >
                                                        <FileText size={12} />
                                                    </button>
                                                </Tooltip>
                                                <Tooltip title={t('common:download', '下载')}>
                                                    <button
                                                        type="button"
                                                        className={s.iconBtn}
                                                        onClick={() => void handleDownload(entry)}
                                                    >
                                                        <Download size={12} />
                                                    </button>
                                                </Tooltip>
                                            </>
                                        )}
                                        <Tooltip title={t('common:delete', '删除')}>
                                            <button
                                                type="button"
                                                className={`${s.iconBtn} ${s.danger}`}
                                                onClick={() => handleDelete(entry)}
                                            >
                                                <Trash2 size={12} />
                                            </button>
                                        </Tooltip>
                                    </div>
                                    <span className={s.rowSize}>
                                        {entry.isDir ? '—' : formatSize(entry.size)}
                                    </span>
                                </div>
                            </div>
                        ))
                    )}
                </Spin>

                {dragOver && (
                    <div className={s.dropMask}>
                        <Upload size={22} />
                        <span>{t('file:dropToUpload', '松开以上传到当前目录')}</span>
                    </div>
                )}
            </div>

            <div className={s.footer}>
                <span>
                    {visibleEntries.length} {t('common:items', '项')}
                </span>
                <span>{t('file:dropHint', '支持拖拽上传 · 双击编辑')}</span>
            </div>

            <ContextMenu state={menu} onClose={() => setMenu(closedMenu)} />
            <PromptModal state={prompt} onCancel={() => setPrompt(emptyPrompt)} />
            <ConfirmModal state={confirm} onCancel={() => setConfirm(emptyConfirm)} />
            <FileEditorModal
                open={!!editFilePath}
                filePath={editFilePath}
                readContent={ops.read}
                writeContent={async (fp, content) => {
                    await ops.write(fp, content)
                    void loadDir(pathRef.current)
                }}
                onClose={handleCloseEditor}
            />
        </div>
    )
}
