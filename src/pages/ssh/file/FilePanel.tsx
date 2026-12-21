import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Checkbox, Popover, toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import {
    ArrowDown, ArrowUp, Copy, Download, FileArchive, FileCode2,
    FileImage, FileJson, FilePlus2, FileText, Folder, FolderOpen, FolderPlus, Link as LinkIcon,
    Pencil, Search, SearchX, SlidersHorizontal, Trash2, Upload, X,
} from 'lucide-react'
import FilePathBar from './FilePathBar'
import ContextMenu, { closedMenu, MenuItem, MenuState } from '@/components/ContextMenu'
import { ConfirmModal, ConfirmState, PromptModal, PromptState } from '@/components/Modal'
import FileEditorModal from '@/pages/ssh/file/FileEditorModal'
import TransferBar from '@/components/TransferBar'
import ResizableTable, { ColDef } from '@/components/ResizableTable'
import { API, subscribe } from '@/api'
import { FileItem, UploadEstimate } from '@/types'
import { copyText, errorMessage, formatSize, formatTime } from '@/utils'
import { confirmUploadWithSpaceCheck } from '@/utils/useSshNativeDrop'
import {
    buildDropBatches,
    extractDroppedEntriesSync,
    streamDropBatches,
} from '@/pages/ssh/file/dropTree'
import fp from '@/pages/ssh/file/FilePanel.module.less'
import { useFileDropActive } from '@/contexts/DragDropContext'

interface Props {
    sessionId: string
    homeDir: string
    nativeDrop: boolean
    reconnectSeq?: number
    onPathChange: (path: string) => void
}

type SortKey = 'name' | 'size' | 'modTime' | 'mode'
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function FileIcon({ item }: { item: FileItem }) {
    if (item.isLink) return <LinkIcon className={fp.link} size={16} />
    if (item.isDir) return <Folder className={fp.dir} size={17} />
    const ext = item.name.split('.').pop()?.toLowerCase() || ''
    if (/^(zip|7z|tar|gz|xz|rar|bz2|tgz)$/.test(ext)) return <FileArchive className={fp.archive} size={16} />
    if (/^(png|svg|jpe?g|webp|gif|ico)$/.test(ext)) return <FileImage className={fp.image} size={16} />
    if (/^(json|ya?ml|toml|ini|conf|env)$/.test(ext)) return <FileJson className={fp.config} size={16} />
    if (/^(sh|py|go|js|ts|tsx|rs|java|html|css|sql|php)$/.test(ext)) return <FileCode2 className={fp.code} size={16} />
    return <FileText size={16} />
}

const emptyPrompt: PromptState = { open: false, title: '', value: '' }
const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }

export default function FilePanel({ sessionId, homeDir, nativeDrop, reconnectSeq = 0, onPathChange }: Props) {
    const { t } = useTranslation(['file', 'common'])
    const [path, setPath] = useState(homeDir || '/')
    const tableRef = useRef<HTMLDivElement>(null)
    const searchRef = useRef<HTMLInputElement>(null)
    const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'name', desc: false })
    const [loadError, setLoadError] = useState('')
    const [items, setItems] = useState<FileItem[]>([])
    const [selected, setSelected] = useState<string[]>([])
    const [loading, setLoading] = useState(false)
    const [showHidden, setShowHidden] = useState(false)
    const [wide, setWide] = useState(false)
    const [timeOverride, setTimeOverride] = useState<boolean>()
    const showTime = timeOverride ?? wide
    const [showMode, setShowMode] = useState(false)
    const [filter, setFilter] = useState('')
    const [menu, setMenu] = useState<MenuState>(closedMenu)
    const [prompt, setPrompt] = useState<PromptState>(emptyPrompt)
    const [confirm, setConfirm] = useState<ConfirmState>(emptyConfirm)
    const [editFilePath, setEditFilePath] = useState('')
    const [dragOver, setDragOver] = useState(false)
    const isNativeDropActive = useFileDropActive(sessionId)
    const isDropActive = nativeDrop ? isNativeDropActive : (dragOver || isNativeDropActive)
    const anchor = useRef('')

    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 510))
        observer.observe(tableRef.current!)
        return () => observer.disconnect()
    }, [])

    const onPathChangeRef = useRef(onPathChange)
    onPathChangeRef.current = onPathChange

    const pathRef = useRef(path)
    pathRef.current = path

    const refreshTimer = useRef<number | undefined>(undefined)
    const request = useRef(0)
    const navigating = useRef(false)
    const load = useCallback(async (target: string, quiet = false) => {
        // A transfer completion must not take the user back to an earlier directory.
        if (quiet && (navigating.current || target !== pathRef.current)) return
        window.clearTimeout(refreshTimer.current)
        const id = ++request.current
        if (!quiet) {
            navigating.current = true
            setLoading(true)
            setMenu(closedMenu)
        }
        try {
            const listing = await API.listDir(sessionId, target)
            if (id !== request.current) return
            const entries = listing.items || []
            setItems(entries)
            setLoadError('')
            if (listing.path !== pathRef.current) {
                setFilter('')
                setSelected([])
                anchor.current = ''
                tableRef.current?.firstElementChild?.scrollTo(0, 0)
            } else {
                const paths = new Set(entries.map(item => item.path))
                setSelected(prev => prev.filter(p => paths.has(p)))
            }
            pathRef.current = listing.path
            setPath(listing.path)
            onPathChangeRef.current?.(listing.path)
        } catch (err) {
            if (id !== request.current) return
            if (target === pathRef.current) setLoadError(errorMessage(err))
            toast.error(errorMessage(err))
        } finally {
            if (id === request.current) {
                navigating.current = false
                setLoading(false)
            }
        }
    }, [sessionId])

    useEffect(() => {
        void load(homeDir || '/')
        return () => {
            request.current++
            window.clearTimeout(refreshTimer.current)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionId])

    const prevReconnectSeqRef = useRef(reconnectSeq)
    useEffect(() => {
        if (reconnectSeq > 0 && reconnectSeq !== prevReconnectSeqRef.current) {
            prevReconnectSeqRef.current = reconnectSeq
            void load(pathRef.current || homeDir || '/', true)
        } else {
            prevReconnectSeqRef.current = reconnectSeq
        }
    }, [reconnectSeq, homeDir, load])

    useEffect(() => {
        return subscribe('sftp:changed', (payload: { sessionId: string; path: string }) => {
            if (payload?.sessionId === sessionId && payload?.path === pathRef.current) {
                // Coalesce bursts from uploads and explicit refreshes after a file action.
                window.clearTimeout(refreshTimer.current)
                refreshTimer.current = window.setTimeout(() => void load(payload.path, true), 120)
            }
        })
    }, [sessionId, load])

    useEffect(() => {
        if ((!showTime && sort.key === 'modTime') || (!showMode && sort.key === 'mode')) {
            setSort({ key: 'name', desc: false })
        }
    }, [showMode, showTime, sort.key])

    const visible = useMemo(() => {
        const kw = filter.trim().toLowerCase()
        return items.filter(item =>
            (showHidden || !item.name.startsWith('.')) && (!kw || item.name.toLowerCase().includes(kw))
        ).sort((a, b) => {
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
            const key = sort.key
            const diff = key === 'name' || key === 'mode'
                ? byName.compare(a[key], b[key])
                : key === 'size' && a.isDir ? 0 : a[key] - b[key]
            return (sort.desc ? -diff : diff) || byName.compare(a.name, b.name)
        })
    }, [items, showHidden, filter, sort])

    const hiddenCount = useMemo(() => items.filter(item => item.name.startsWith('.')).length, [items])
    const selectedPaths = useMemo(() => new Set(selected), [selected])
    const single = selected.length === 1 ? visible.find(item => item.path === selected[0]) : undefined
    const selectedSizeText = useMemo(() => {
        if (!selectedPaths.size) return ''
        const files = visible.filter(item => !item.isDir && selectedPaths.has(item.path))
        return files.length ? formatSize(files.reduce((sum, item) => sum + item.size, 0)) : ''
    }, [visible, selectedPaths])

    const clearSelection = () => {
        setSelected([])
        anchor.current = ''
    }

    const selectAll = () => {
        setSelected(visible.map(item => item.path))
        anchor.current = visible[0]?.path || ''
    }

    const toggleItem = (item: FileItem) => {
        setSelected(prev => prev.includes(item.path) ? prev.filter(p => p !== item.path) : [...prev, item.path])
        anchor.current = item.path
    }

    const onRowClick = (e: React.MouseEvent, item: FileItem, index: number) => {
        tableRef.current?.focus({ preventScroll: true })
        const start = e.shiftKey ? visible.findIndex(row => row.path === anchor.current) : -1
        if (start >= 0) {
            setSelected(visible.slice(Math.min(start, index), Math.max(start, index) + 1).map(row => row.path))
        } else if (e.ctrlKey || e.metaKey) {
            toggleItem(item)
        } else {
            setSelected([item.path])
            anchor.current = item.path
        }
    }

    const cols = useMemo<ColDef[]>(() => {
        const header = (key: SortKey, label: string) => {
            const active = sort.key === key
            return {
                key,
                sort: active ? (sort.desc ? 'descending' as const : 'ascending' as const) : undefined,
                label: <button className={fp.sortButton} onClick={() => setSort({ key, desc: active ? !sort.desc : key === 'size' || key === 'modTime' })}>
                    {label}
                    {active && sort.desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
                </button>,
            }
        }
        const list: ColDef[] = [
            { ...header('name', t('common:name')), width: 130, minWidth: 115 },
            { ...header('size', t('common:size')), width: 90, minWidth: 72, autoExpand: false, align: 'right' },
        ]
        if (showTime) list.push({ ...header('modTime', t('modTime')), width: 149, minWidth: 105, autoExpand: false })
        if (showMode) list.push({ ...header('mode', t('permissions')), width: 105, minWidth: 80, autoExpand: false })
        return list
    }, [showTime, showMode, sort, t])

    const askEdit = (item: FileItem) => {
        if (item.isDir) return
        setEditFilePath(item.path)
    }

    const open = (item: FileItem) => {
        if (item.isDir) void load(item.path)
        else askEdit(item)
    }

    const download = async (paths: string[]) => {
        if (!paths.length) return
        try {
            await API.downloadPaths(sessionId, paths)
        } catch (err) {
            toast.error(errorMessage(err))
        }
    }

    const confirmSpaceAndRun = useCallback(
        async (
            estimateFn: () => Promise<UploadEstimate>,
            runUpload: () => Promise<void>
        ) => {
            await confirmUploadWithSpaceCheck({
                estimateFn,
                runUpload,
                setConfirm,
                emptyConfirm,
                t,
                titleKey: 'file:insufficientSpaceTitle',
                messageKey: 'file:insufficientSpaceDesc',
                confirmTextKey: 'file:confirmUpload',
            })
        },
        [t]
    )

    const handleCloseEditor = useCallback(() => setEditFilePath(''), [])

    const safeUploadPaths = useCallback(
        async (remoteDir: string, localPaths: string[]) => {
            if (!localPaths.length) return
            await confirmSpaceAndRun(
                () => API.estimateUpload(sessionId, remoteDir, localPaths),
                async () => {
                    try {
                        await API.uploadPaths(sessionId, remoteDir, localPaths)
                    } catch (err) {
                        toast.error(errorMessage(err))
                    }
                }
            )
        },
        [sessionId, confirmSpaceAndRun]
    )

    const uploadViaDialog = useCallback(async () => {
        try {
            const files = await API.chooseLocalFiles()
            if (files && files.length) {
                await safeUploadPaths(path, files)
            }
        } catch (err) {
            toast.error(errorMessage(err))
        }
    }, [path, safeUploadPaths])

    const uploadFolderViaDialog = useCallback(async () => {
        try {
            const dir = await API.chooseLocalFolder()
            if (dir) await safeUploadPaths(path, [dir])
        } catch (err) {
            toast.error(errorMessage(err))
        }
    }, [path, safeUploadPaths])

    const askName = (kind: 'newFile' | 'newFolder' | 'rename', item?: FileItem) => {
        setPrompt({
            open: true,
            title: t(`file:${kind}Title`),
            label: t(`file:${kind}Prompt`),
            value: item?.name ?? (kind === 'newFile' ? 'new-file.txt' : 'new-folder'),
            onConfirm: async value => {
                if (value === '.' || value === '..' || value.includes('/')) {
                    toast.error(t('invalidName'))
                    return
                }
                if (value !== item?.name && items.some(row => row.name === value)) {
                    toast.error(t('nameExists'))
                    return
                }
                setPrompt(emptyPrompt)
                if (value === item?.name) return
                try {
                    if (item) await API.rename(sessionId, item.path, value)
                    else if (kind === 'newFolder') await API.makeDir(sessionId, path, value)
                    else await API.writeRemoteFile(sessionId, path.endsWith('/') ? path + value : path + '/' + value, '')
                    if (pathRef.current === path) {
                        setFilter('')
                        if (value.startsWith('.')) setShowHidden(true)
                        await load(path, true)
                    }
                } catch (err) {
                    toast.error(errorMessage(err))
                }
            },
        })
    }

    const askNewFile = () => askName('newFile')
    const askNewFolder = () => askName('newFolder')
    const askRename = (item: FileItem) => askName('rename', item)

    const askDelete = (paths: string[]) => {
        if (!paths.length) return
        setConfirm({
            open: true,
            title: t('file:deleteTitle'),
            danger: true,
            message: paths.length === 1
                ? t('deleteOne', { name: paths[0].split('/').pop() })
                : t('file:deleteConfirm', { count: paths.length }),
            confirmText: t('common:delete'),
            onConfirm: async () => {
                setConfirm(emptyConfirm)
                try {
                    await API.removePaths(sessionId, paths)
                    await load(path, true)
                } catch (err) {
                    toast.error(errorMessage(err))
                }
            },
        })
    }

    const copyPaths = async (paths: string[]) => {
        if (await copyText(paths.join('\n'))) toast.success(t('copiedPath'))
    }

    const itemMenu = (item: FileItem, targets: string[]): MenuItem[] => [
        ...(item.isDir
            ? [{ key: 'open', label: t('file:open'), icon: 'folder' as const, onClick: () => load(item.path) }]
            : [{ key: 'edit', label: t('file:editFile'), icon: 'edit' as const, disabled: targets.length > 1, onClick: () => askEdit(item) }]),
        { key: 'download', label: targets.length > 1 ? t('file:downloadWithCount', { count: targets.length }) : t('file:download'), icon: 'download', onClick: () => download(targets) },
        { key: 'rename', label: t('file:rename'), icon: 'edit', disabled: targets.length > 1, onClick: () => askRename(item) },
        { key: 'copy', label: t('file:copyPath'), icon: 'copy', onClick: () => copyPaths(targets) },
        { key: 'd1', label: '', divider: true },
        { key: 'upload', label: t('file:uploadToCurrent'), icon: 'upload', onClick: uploadViaDialog },
        { key: 'uploadDir', label: t('file:uploadFolderToCurrent', { defaultValue: '上传文件夹到当前目录' }), icon: 'uploadDir', onClick: uploadFolderViaDialog },
        { key: 'newFile', label: t('file:newFile'), icon: 'edit', onClick: askNewFile },
        { key: 'mkdir', label: t('file:newFolder'), icon: 'newFolder', onClick: askNewFolder },
        { key: 'd2', label: '', divider: true },
        { key: 'delete', label: t('common:delete'), icon: 'trash', danger: true, onClick: () => askDelete(targets) },
    ]

    const blankMenu = (): MenuItem[] => [
        { key: 'upload', label: t('file:uploadFile'), icon: 'upload', onClick: uploadViaDialog },
        { key: 'uploadDir', label: t('file:uploadFolder'), icon: 'uploadDir', onClick: uploadFolderViaDialog },
        { key: 'newFile', label: t('file:newFile'), icon: 'edit', onClick: askNewFile },
        { key: 'mkdir', label: t('file:newFolder'), icon: 'newFolder', onClick: askNewFolder },
        { key: 'd1', label: '', divider: true },
        { key: 'copy', label: t('file:copyCurrentPath'), icon: 'copy', onClick: async () => { if (await copyText(path)) toast.success(t('file:copiedCurrentPath')) } },
        { key: 'refresh', label: t('common:refresh'), icon: 'refresh', onClick: () => load(path) },
    ]

    const showItemMenu = (item: FileItem, x: number, y: number) => {
        const targets = selectedPaths.has(item.path) ? selected : [item.path]
        if (targets !== selected) {
            setSelected(targets)
            anchor.current = item.path
        }
        setMenu({ open: true, x, y, items: itemMenu(item, targets) })
    }

    const onListKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (loading || e.nativeEvent.isComposing || menu.open) return
        if (e.target !== e.currentTarget) return
        const key = e.key
        if (e.ctrlKey || e.metaKey) {
            if (key.toLowerCase() === 'a') selectAll()
            else if (key.toLowerCase() === 'f') searchRef.current?.select()
            else return
        } else if (key === 'Escape') clearSelection()
        else if (key === 'Enter' && single) open(single)
        else if (key === 'F2' && single) askRename(single)
        else if (key === 'Delete' && selected.length) askDelete(selected)
        else if ((key === 'ArrowUp' || key === 'ArrowDown') && visible.length) {
            const current = visible.findIndex(item => item.path === selected[selected.length - 1])
            const next = Math.max(0, Math.min(visible.length - 1, current + (key === 'ArrowUp' ? -1 : 1)))
            anchor.current = visible[next].path
            setSelected([anchor.current])
            e.currentTarget.querySelectorAll('tbody tr')[next]?.scrollIntoView({ block: 'nearest' })
        } else return
        e.preventDefault()
        e.stopPropagation()
    }

    /* ---------------- 浏览器降级拖拽（支持文件与文件夹目录树流式分块上传） ---------------- */

    const onDrop = async (e: React.DragEvent) => {
        if (nativeDrop) return
        e.preventDefault()
        e.stopPropagation()
        setDragOver(false)

        // 必须在首个 await 前同步捕获 webkitGetAsEntry 与 fallback files
        const extracted = extractDroppedEntriesSync(e.dataTransfer)
        if (!extracted.entries.length && !extracted.fallbackFiles.length) return

        const targetDir = path
        let batches
        try {
            batches = await buildDropBatches(extracted)
        } catch (err) {
            toast.error(
                t('file:dropReadDirFailed', {
                    error: errorMessage(err),
                    defaultValue: `读取拖入目录内容失败: ${errorMessage(err)}`,
                })
            )
            return
        }
        if (!batches.length) return

        const totalSize = batches.reduce((sum, b) => sum + b.totalSize, 0)
        await confirmSpaceAndRun(
            () => API.estimateUploadData(sessionId, targetDir, totalSize),
            async () => {
                try {
                    await streamDropBatches(sessionId, targetDir, batches)
                } catch (err) {
                    toast.error(errorMessage(err))
                } finally {
                    void load(targetDir, true)
                }
            }
        )
    }

    return (
        <section
            className={`${fp.filePanel}${isDropActive ? ' ' + fp.dragOver : ''}`}
            data-file-drop-target="true"
            data-session-id={sessionId}
            data-path={path}
            onDragOver={(e) => {
                if (nativeDrop) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                setDragOver(true)
            }}
            onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return
                if (!nativeDrop) setDragOver(false)
            }}
            onDrop={onDrop}
        >
            <FilePathBar path={path} homeDir={homeDir} loading={loading} navigate={load} />

            <div className={fp.fileToolbar}>
                {selected.length > 0 && !loading ? (
                    <div className={fp.actionGroup}>
                        <Button size="sm" variant="primary" title={t('download')} aria-label={t('download')}
                            className={fp.mainAction} icon={<Download size={15} />} onClick={() => download(selected)}>
                            <span>{t('download')}</span>
                        </Button>
                        {single && <Button size="sm" variant="ghost" title={t('rename') + ' (F2)'} aria-label={t('rename')}
                            icon={<Pencil size={15} />} onClick={() => askRename(single)} />}
                        <Button size="sm" variant="ghost" title={t('copyPath')} aria-label={t('copyPath')}
                            icon={<Copy size={15} />} onClick={() => copyPaths(selected)} />
                        <Button size="sm" variant="danger-ghost" title={t('common:delete')} aria-label={t('common:delete')}
                            icon={<Trash2 size={15} />} onClick={() => askDelete(selected)} />
                        <Button size="sm" variant="ghost" title={t('clearSelection') + ' (Esc)'} aria-label={t('clearSelection')}
                            icon={<X size={15} />} onClick={clearSelection} />
                    </div>
                ) : (
                    <div className={fp.actionGroup}>
                        <Button size="sm" variant="ghost" disabled={loading} title={t('newFolder')} aria-label={t('newFolder')}
                            className={fp.createAction} icon={<FolderPlus size={16} />} onClick={askNewFolder}>
                            <span>{t('newFolder')}</span>
                        </Button>
                        <Button size="sm" variant="ghost" disabled={loading} title={t('newFile')} aria-label={t('newFile')}
                            className={fp.createAction} icon={<FilePlus2 size={16} />} onClick={askNewFile}>
                            <span>{t('newFile')}</span>
                        </Button>
                    </div>
                )}
                <Input ref={searchRef} size="sm" className={fp.filterInput} value={filter} allowClear
                    prefix={<Search size={14} />} placeholder={t('filterPlaceholder')} aria-label={t('filterPlaceholder')}
                    onValueChange={value => { setFilter(value); clearSelection() }}
                    onKeyDown={e => {
                        if (e.key === 'Escape') {
                            setFilter('')
                            clearSelection()
                            tableRef.current?.focus()
                        }
                    }} />
                <Popover placement="bottom-end" title={t('viewOptions')} content={
                    <div className={fp.viewDropdownCard}>
                        <Checkbox checked={showHidden} onCheckedChange={value => { setShowHidden(value); clearSelection() }}>
                            {t('showHidden')}
                        </Checkbox>
                        <Checkbox checked={showTime} onCheckedChange={setTimeOverride}>{t('modTime')}</Checkbox>
                        <Checkbox checked={showMode} onCheckedChange={setShowMode}>{t('permissions')}</Checkbox>
                    </div>
                }>
                    <Button size="sm" variant="ghost" title={t('viewOptions')} aria-label={t('viewOptions')}
                        className={showHidden || showMode || showTime !== wide ? fp.active : undefined}
                        icon={<SlidersHorizontal size={15} />} />
                </Popover>
            </div>

            <div
                className={fp.tableContainer} ref={tableRef} tabIndex={0}
                aria-label={t('fileList')} onKeyDown={onListKey}
                onContextMenu={(e) => {
                    if ((e.target as HTMLElement).closest(`.${fp.fileTr}`)) return
                    e.preventDefault()
                    clearSelection()
                    setMenu({ open: true, x: e.clientX, y: e.clientY, items: blankMenu() })
                }}
                onMouseDown={(e) => {
                    const el = e.target as HTMLElement
                    if (
                        el.closest('th') ||
                        el.closest(`.${fp.fileTr}`) ||
                        el.closest('[role="menu"]') ||
                        el.closest('button') ||
                        el.closest('input')
                    ) {
                        return
                    }
                    clearSelection()
                }}
            >
                <ResizableTable
                    cols={cols}
                    data={visible}
                    className={fp.sftpTable}
                >
                    <tbody>
                        {loading && (
                            <tr>
                                <td colSpan={cols.length} className={fp.fileEmpty}>
                                    {t('common:loading')}
                                </td>
                            </tr>
                        )}
                        {!loading && visible.length === 0 && (
                            <tr>
                                <td colSpan={cols.length} className={fp.fileEmpty}>
                                    <div className={fp.emptyState}>
                                        {filter ? <SearchX size={30} /> : <FolderOpen size={32} />}
                                        <span>{loadError || (filter ? t('noMatches') : items.length ? t('onlyHidden') : t('emptyDir'))}</span>
                                        {loadError ? (
                                            <Button size="sm" onClick={() => load(path)}>{t('common:refresh')}</Button>
                                        ) : filter ? (
                                            <Button size="sm" onClick={() => setFilter('')}>{t('resetFilter')}</Button>
                                        ) : items.length ? (
                                            <Button size="sm" onClick={() => setShowHidden(true)}>{t('showHidden')}</Button>
                                        ) : (
                                            <Button size="sm" icon={<Upload size={14} />} onClick={uploadViaDialog}>{t('uploadFile')}</Button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        )}
                        {!loading &&
                            visible.map((item, index) => {
                                const isSelected = selectedPaths.has(item.path)
                                const ext = item.isDir ? '' : item.name.match(/(?<=.)\.[a-z0-9]{1,8}$/i)?.[0] || ''
                                const modified = showTime ? formatTime(item.modTime) : ''
                                return (
                                    <tr
                                        key={item.path}
                                        className={fp.fileTr}
                                        aria-selected={isSelected}
                                        onClick={(e) => onRowClick(e, item, index)}
                                        onDoubleClick={() => open(item)}
                                        onContextMenu={(e) => {
                                            e.preventDefault()
                                            e.stopPropagation()
                                            showItemMenu(item, e.clientX, e.clientY)
                                        }}
                                    >
                                        <td>
                                            <div className={fp.cellName}>
                                                <FileIcon item={item} />
                                                <span className={fp.fileName} title={item.path}>
                                                    <span>{ext ? item.name.slice(0, -ext.length) : item.name}</span>{ext}
                                                </span>
                                            </div>
                                        </td>
                                        <td className={fp.cellSize} data-numeric>
                                            {item.isDir ? <span className={fp.dash}>—</span> : formatSize(item.size)}
                                        </td>
                                        {showTime && (
                                            <td className={fp.cellTime} title={modified}>
                                                {modified}
                                            </td>
                                        )}
                                        {showMode && (
                                            <td className={fp.cellMode} title={item.mode}>
                                                {item.mode}
                                            </td>
                                        )}
                                    </tr>
                                )
                            })}
                    </tbody>
                </ResizableTable>
            </div>

            <div className={fp.fileStatus}>
                <div className={fp.statusLeft} aria-live="polite">
                    {selected.length ? (
                        <span className={fp.statusSelected}>
                            {t('selectedCount', { count: selected.length })}
                            {selectedSizeText && ' · ' + selectedSizeText}
                        </span>
                    ) : (
                        <span>{t('itemsCount', { count: visible.length })}</span>
                    )}
                    {!showHidden && hiddenCount > 0 && (
                        <button className={fp.hiddenCount} onClick={() => setShowHidden(true)} title={t('showHidden')}>
                            {t('hiddenCount', { count: hiddenCount })}
                        </button>
                    )}
                </div>
                <TransferBar key={sessionId} sessionId={sessionId} />
            </div>

            {isDropActive && (
                <div className={fp.dropHint}>
                    <Upload size={28} />
                    <span>{t('file:dropToUpload', { path, defaultValue: `释放以上传到 ${path}` })}</span>
                </div>
            )}

            <ContextMenu state={menu} onClose={() => setMenu(closedMenu)} />
            <PromptModal state={prompt} onCancel={() => setPrompt(emptyPrompt)} />
            <ConfirmModal state={confirm} onCancel={() => setConfirm(emptyConfirm)} />
            <FileEditorModal
                open={!!editFilePath}
                sessionId={sessionId}
                filePath={editFilePath}
                onClose={handleCloseEditor}
            />
        </section>
    )
}
