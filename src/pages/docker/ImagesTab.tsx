import { useState, useEffect } from 'react'
import {
    DataTable,
    type DataTableColumn,
    Button,
    Input,
    Inline,
    Tag,
    Modal,
    Tooltip,
    toast,
    Popconfirm,
} from '@/components/ui'
import {
    Download,
    Upload,
    Play,
    Trash2,
    Code,
    RefreshCw,
    Search,
    HardDriveDownload,
} from 'lucide-react'
import { API, subscribe } from '@/api'
import type { DockerImageInfo } from '@/types'
import { useTranslation } from 'react-i18next'
import InspectModal from './components/InspectModal'
import s from './DockerClient.module.less'

interface Props {
    serverId: string
    refreshSignal?: number
    onMutate?: () => void
    onRunImage?: (imageName: string) => void
}

export default function ImagesTab({ serverId, refreshSignal = 0, onMutate, onRunImage }: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const [images, setImages] = useState<DockerImageInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [busyMap, setBusyMap] = useState<Record<string, string>>({})
    const [searchKw, setSearchKw] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)

    // 导入镜像状态
    const [importing, setImporting] = useState(false)

    // 拉取镜像模态框
    const [pullModal, setPullModal] = useState(false)
    const [pullImageName, setPullImageName] = useState('')
    const [pulling, setPulling] = useState(false)
    const [pullLayers, setPullLayers] = useState<
        Record<string, { id: string; status: string; progress: string; current: number; total: number }>
    >({})
    const [pullLayerOrder, setPullLayerOrder] = useState<string[]>([])
    const [pullStatusLines, setPullStatusLines] = useState<string[]>([])
    const [pullError, setPullError] = useState('')

    // Inspect 模态框
    const [inspectModal, setInspectModal] = useState<{ open: boolean; title: string; json: string }>({
        open: false,
        title: '',
        json: '',
    })

    // 强制删除确认模态框
    const [forceDeleteModal, setForceDeleteModal] = useState<{
        open: boolean
        img: DockerImageInfo | null
        displayName: string
        errorText: string
        loading: boolean
    }>({
        open: false,
        img: null,
        displayName: '',
        errorText: '',
        loading: false,
    })

    const fetchImages = async () => {
        setLoading(true)
        try {
            const list = await API.dockerListImages(serverId)
            setImages(list)
        } catch (err: any) {
            toast.error(t('images.fetchFail', { defaultValue: '获取镜像列表失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        fetchImages()
    }, [serverId])

    useEffect(() => {
        if (refreshSignal > 0) {
            fetchImages()
        }
    }, [refreshSignal])

    const handlePull = async () => {
        const imageName = pullImageName.trim()
        if (!imageName) {
            toast.warning(t('images.reqName', '请输入要拉取的镜像名称'))
            return
        }
        const pullId = `pull-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        setPulling(true)
        setPullError('')
        setPullLayers({})
        setPullLayerOrder([])
        setPullStatusLines([
            t('images.pullConnecting', { defaultValue: '正在连接仓库拉取 {{name}} ...', name: imageName }),
        ])

        const unsub = subscribe(
            'docker:pull_progress',
            (ev: {
                pullId: string
                layerId: string
                status: string
                progress: string
                current?: number | null
                total?: number | null
            }) => {
                if (!ev || ev.pullId !== pullId) return
                if (ev.layerId) {
                    setPullLayerOrder((prev) => (prev.includes(ev.layerId) ? prev : [...prev, ev.layerId]))
                    setPullLayers((prev) => {
                        const existing = prev[ev.layerId]
                        const total = ev.total && ev.total > 0 ? ev.total : existing?.total || 0
                        const isDone =
                            ev.status === 'Pull complete' ||
                            ev.status === 'Already exists' ||
                            ev.status === 'Download complete'
                        const current = isDone && total > 0
                            ? total
                            : ev.current !== undefined && ev.current !== null
                              ? ev.current
                              : existing?.current || 0
                        return {
                            ...prev,
                            [ev.layerId]: {
                                id: ev.layerId,
                                status: ev.status || existing?.status || '',
                                progress: ev.progress || (isDone ? '' : existing?.progress || ''),
                                current,
                                total,
                            },
                        }
                    })
                } else if (ev.status) {
                    setPullStatusLines((prev) =>
                        prev[prev.length - 1] === ev.status ? prev : [...prev, ev.status],
                    )
                }
            },
        )

        try {
            await API.dockerPullImage(serverId, imageName, pullId)
            setPullStatusLines((prev) => [...prev, t('images.pullDone', '镜像拉取完成！')])
            toast.success(t('images.pullSuccessToast', { defaultValue: '镜像 [{{name}}] 拉取完成', name: imageName }))
            fetchImages()
            onMutate?.()
        } catch (err: any) {
            const errMsg = t('images.pullFail', {
                defaultValue: '拉取镜像失败: {{error}}',
                error: err.message || String(err),
            })
            setPullError(errMsg)
            toast.error(errMsg)
        } finally {
            unsub()
            setPulling(false)
        }
    }

    const handleSaveImage = async (img: DockerImageInfo) => {
        if (busyMap[img.id]) return
        const fullImage = (img.repository && img.tag && img.tag !== '<none>')
            ? `${img.repository}:${img.tag}`
            : (img.repository && img.repository !== '<none>')
                ? img.repository
                : img.id
        const repoClean = (img.repository || 'image').replace(/[\/\\:]/g, '_')
        const tagClean = (img.tag || 'latest').replace(/[\/\\:]/g, '_')
        const defaultName = `${repoClean}_${tagClean}.tar`

        setBusyMap((prev) => ({ ...prev, [img.id]: 'save' }))
        const hide = toast.loading(t('images.exportPreparing', { defaultValue: '正在准备导出镜像 {{name}} ...', name: fullImage }), 0)
        try {
            const savePath = await API.dockerSaveImage(serverId, fullImage, defaultName)
            hide()
            if (savePath) {
                toast.success(t('images.exportSuccess', { defaultValue: '镜像已导出至: {{path}}', path: savePath }))
            }
        } catch (err: any) {
            hide()
            toast.error(t('images.exportFail', { defaultValue: '导出镜像失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setBusyMap((prev) => {
                const next = { ...prev }
                delete next[img.id]
                return next
            })
        }
    }

    const handleLoadImage = async () => {
        setImporting(true)
        const hide = toast.loading(t('images.importLoading', '正在导入镜像文件 (.tar) ...'), 0)
        try {
            const result = await API.dockerLoadImage(serverId)
            hide()
            if (result) {
                toast.success(t('images.importSuccess', '镜像导入成功'))
                fetchImages()
                onMutate?.()
            }
        } catch (err: any) {
            hide()
            toast.error(t('images.importFail', { defaultValue: '导入镜像失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setImporting(false)
        }
    }

    const handleDelete = async (img: DockerImageInfo, force: boolean) => {
        if (busyMap[img.id]) return
        const displayName =
            img.repository && img.repository !== '<none>'
                ? `${img.repository}:${img.tag || 'latest'}`
                : img.shortId
        setBusyMap((prev) => ({ ...prev, [img.id]: 'delete' }))
        const hide = toast.loading(t('images.deleting', { defaultValue: '正在删除镜像 [{{name}}]...', name: displayName }), 0)
        try {
            await API.dockerRemoveImage(serverId, img.id, force)
            toast.success(t('images.deleteSuccess', { defaultValue: '已删除镜像 [{{name}}]', name: displayName }))
            fetchImages()
            onMutate?.()
        } catch (err: any) {
            const errText = err?.message || String(err)
            if (!force) {
                setForceDeleteModal({
                    open: true,
                    img,
                    displayName,
                    errorText: errText,
                    loading: false,
                })
            } else {
                toast.error(t('images.deleteFail', { defaultValue: '删除镜像失败: {{error}}', error: errText }))
            }
        } finally {
            hide()
            setBusyMap((prev) => {
                const next = { ...prev }
                delete next[img.id]
                return next
            })
        }
    }

    const openInspect = async (img: DockerImageInfo) => {
        if (busyMap[img.id]) return
        setBusyMap((prev) => ({ ...prev, [img.id]: 'inspect' }))
        try {
            const json = await API.dockerInspectImage(serverId, img.id)
            setInspectModal({
                open: true,
                title: t('images.inspectTitle', { defaultValue: '镜像详情 (Inspect): {{name}}', name: `${img.repository}:${img.tag}` }),
                json,
            })
        } catch (err: any) {
            toast.error(t('images.inspectFail', { defaultValue: '获取详情失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setBusyMap((prev) => {
                const next = { ...prev }
                delete next[img.id]
                return next
            })
        }
    }

    const formatDate = (timestamp: number) => {
        if (!timestamp) return '-'
        return new Date(timestamp * 1000).toLocaleString()
    }

    const filtered = images.filter((img) => {
        if (searchKw.trim()) {
            const kw = searchKw.toLowerCase()
            const matchRepo = img.repository.toLowerCase().includes(kw)
            const matchTag = img.tag.toLowerCase().includes(kw)
            const matchId = img.shortId.toLowerCase().includes(kw)
            if (!matchRepo && !matchTag && !matchId) return false
        }
        return true
    })

    const columns: DataTableColumn<DockerImageInfo>[] = [
        {
            title: t('images.colRepo', '仓库名称 / 镜像 (Repository)'),
            dataIndex: 'repository',
            render: (repo: string, record) => (
                <div>
                    <div style={{ fontWeight: 600, color: 'var(--text)' }}>{repo}</div>
                    <div className={s.monoText} style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                        ID: {record.shortId}
                    </div>
                </div>
            ),
        },
        {
            title: t('images.colTag', '标签 (Tag)'),
            dataIndex: 'tag',
            width: 140,
            render: (tag: string) => (
                <Tag tone={tag === 'latest' ? 'blue' : 'default'} className={s.monoText}>
                    {tag}
                </Tag>
            ),
        },
        {
            title: t('images.colSize', '大小 (Size)'),
            dataIndex: 'sizeStr',
            width: 120,
            render: (sizeStr: string) => <span className={s.monoText}>{sizeStr}</span>,
        },
        {
            title: t('images.colCreatedAt', '创建时间'),
            dataIndex: 'created',
            width: 180,
            render: (created: number) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{formatDate(created)}</span>
            ),
        },
        {
            title: t('images.colContainers', '关联容器'),
            dataIndex: 'containers',
            width: 100,
            render: (cnt: number) => (
                <Tag tone={cnt > 0 ? 'info' : 'default'}>{cnt > 0 ? t('images.runningContainers', { count: cnt, defaultValue: `${cnt} 个运行` }) : t('images.unused', '未使用')}</Tag>
            ),
        },
        {
            title: t('images.colActions', '快捷操作'),
            key: 'actions',
            width: 210,
            render: (_, record) => {
                const fullImage =
                    record.repository && record.repository !== '<none>'
                        ? record.tag && record.tag !== '<none>'
                            ? `${record.repository}:${record.tag}`
                            : record.repository
                        : record.id
                const busyAction = busyMap[record.id]
                const isSaving = busyAction === 'save'
                const isInspecting = busyAction === 'inspect'
                const isDeleting = busyAction === 'delete'
                return (
                    <Inline gap={4}>
                        {onRunImage && (
                            <Tooltip content={t('images.runTooltip', '基于此镜像运行容器')}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    style={{ color: 'var(--ok)' }}
                                    icon={<Play size={13} />}
                                    onClick={() => onRunImage(fullImage)}
                                />
                            </Tooltip>
                        )}

                        <Tooltip content={t('images.exportTooltip', '导出/下载镜像为本地文件 (.tar)')}>
                            <Button
                                size="sm"
                                variant="ghost"
                                loading={isSaving}
                                disabled={!!busyAction && !isSaving}
                                icon={<HardDriveDownload size={13} />}
                                onClick={() => handleSaveImage(record)}
                            />
                        </Tooltip>

                        <Tooltip content={t('images.inspectTooltip', '查看 Inspect JSON')}>
                            <Button
                                size="sm"
                                variant="ghost"
                                loading={isInspecting}
                                disabled={!!busyAction && !isInspecting}
                                icon={<Code size={13} />}
                                onClick={() => openInspect(record)}
                            />
                        </Tooltip>

                        <Popconfirm
                            title={t('images.deleteConfirm', '确定要删除此镜像吗？')}
                            description={t('images.deleteDesc', '若镜像被容器使用，删除可能失败，可选择强制删除')}
                            onConfirm={() => handleDelete(record, false)}
                            confirmText={t('images.deleteBtn', '删除')}
                            cancelText={t('images.cancelBtn', '取消')}
                            danger
                            disabled={!!busyAction}
                        >
                            <Tooltip content={t('images.deleteTooltip', '删除镜像')}>
                                <Button
                                    size="sm"
                                    variant="danger-ghost"
                                    loading={isDeleting}
                                    disabled={!!busyAction && !isDeleting}
                                    icon={<Trash2 size={13} />}
                                />
                            </Tooltip>
                        </Popconfirm>
                    </Inline>
                )
            },
        },
    ]

    return (
        <div>
            {/* 顶部工具栏 */}
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <Input
                        placeholder={t('images.searchPlaceholder', '搜索镜像名称 / 标签 / ID...')}
                        prefix={<Search size={13} color="var(--text-dim)" />}
                        value={searchKw}
                        onChange={(e) => {
                            setSearchKw(e.target.value)
                            setPage(1)
                        }}
                        style={{ width: 280 }}
                        size="sm"
                        allowClear
                    />
                </div>

                <div className={s.toolbarRight}>
                    <Button
                        icon={<Upload size={14} />}
                        size="sm"
                        loading={importing}
                        onClick={handleLoadImage}
                    >
                        {t('images.importBtn', '导入镜像')}
                    </Button>
                    <Button
                        variant="primary"
                        icon={<Download size={14} />}
                        size="sm"
                        onClick={() => {
                            setPullLayers({})
                            setPullLayerOrder([])
                            setPullStatusLines([])
                            setPullError('')
                            setPullModal(true)
                        }}
                    >
                        {t('images.pullBtn', '拉取镜像')}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={fetchImages}
                    >
                        {t('common:refresh', '刷新')}
                    </Button>
                </div>
            </div>

            {/* 镜像表格 */}
            <DataTable
                columns={columns}
                dataSource={filtered}
                rowKey="id"
                loading={loading}
                size="sm"
                pagination={{
                    current: page,
                    pageSize: pageSize,
                    total: filtered.length,
                    showSizeChanger: true,
                    pageSizeOptions: ['10', '20', '50', '100'],
                    showTotal: (total) => {
                        const from = total === 0 ? 0 : (page - 1) * pageSize + 1
                        const to = Math.min(page * pageSize, total)
                        return t('common:paginationTotal', { from, to, total, defaultValue: `第 ${from}-${to} 条 / 共 ${total} 条` })
                    },
                    onChange: (p, ps) => {
                        setPage(p)
                        setPageSize(ps)
                    },
                }}
            />

            {/* 拉取镜像模态框 */}
            <Modal
                title={t('images.pullTitle', '在线拉取 Docker 镜像')}
                open={pullModal}
                onOpenChange={(v) => {
                    if (!v && !pulling) setPullModal(false)
                }}
                footer={[
                    <Button key="close" onClick={() => setPullModal(false)} disabled={pulling}>
                        {t('images.close', '关闭')}
                    </Button>,
                    <Button key="pull" variant="primary" loading={pulling} onClick={handlePull}>
                        {t('images.startPull', '开始拉取')}
                    </Button>,
                ]}
                width={620}
                centered
            >
                <div style={{ padding: '8px 0' }}>
                    <div style={{ fontSize: 13, marginBottom: 6, fontWeight: 500 }}>
                        {t('images.pullFullLabel', '镜像完整名称 (包含 Tag，如未填默认为 :latest)')}
                    </div>
                    <Inline gap={6} style={{ width: '100%', marginBottom: 12 }}>
                        <Input
                            style={{ flex: 1 }}
                            placeholder={t('images.pullPlaceholder', '如: nginx:alpine / redis:7 / ghcr.io/owner/repo:tag')}
                            value={pullImageName}
                            onChange={(e) => setPullImageName(e.target.value)}
                            onPressEnter={handlePull}
                        />
                        <Button variant="primary" loading={pulling} onClick={handlePull}>
                            {t('images.pullSubmit', '拉取')}
                        </Button>
                    </Inline>

                    <div style={{ marginBottom: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t('images.presets', '常用推荐:')}</span>
                        <Tag style={{ cursor: 'pointer' }} onClick={() => setPullImageName('nginx:alpine')}>nginx:alpine</Tag>
                        <Tag style={{ cursor: 'pointer' }} onClick={() => setPullImageName('redis:alpine')}>redis:alpine</Tag>
                        <Tag style={{ cursor: 'pointer' }} onClick={() => setPullImageName('postgres:16-alpine')}>postgres:16-alpine</Tag>
                        <Tag style={{ cursor: 'pointer' }} onClick={() => setPullImageName('node:20-alpine')}>node:20-alpine</Tag>
                        <Tag style={{ cursor: 'pointer' }} onClick={() => setPullImageName('alpine:latest')}>alpine:latest</Tag>
                    </div>

                    {(pullLayerOrder.length > 0 || pullStatusLines.length > 0 || pullError) && (
                        <div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>{t('images.pullProgress', '拉取进度日志:')}</div>
                            <div className={s.logTerminal} style={{ height: 240, fontFamily: 'var(--font-mono)', fontSize: 12, overflowY: 'auto' }}>
                                {pullLayerOrder.map((lid) => {
                                    const layer = pullLayers[lid]
                                    if (!layer) return null
                                    return (
                                        <div key={lid} style={{ display: 'flex', alignItems: 'center', gap: 8, lineHeight: '20px', whiteSpace: 'nowrap' }}>
                                            <span style={{ color: 'var(--accent)', minWidth: 96 }}>{layer.id}</span>
                                            <span style={{ minWidth: 130 }}>{layer.status}</span>
                                            {layer.progress && <span style={{ color: 'var(--text-dim)' }}>{layer.progress}</span>}
                                        </div>
                                    )
                                })}
                                {pullStatusLines.map((line, i) => (
                                    <div key={i} style={{ lineHeight: '20px', color: 'var(--text-dim)' }}>{line}</div>
                                ))}
                                {pullError && (
                                    <div style={{ lineHeight: '20px', color: 'var(--danger)', marginTop: 4 }}>{pullError}</div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            </Modal>

            {/* 强制删除确认模态框 */}
            <Modal
                title={t('images.forceDeleteTitle', '常规删除失败，是否强制删除？')}
                open={forceDeleteModal.open}
                onOpenChange={(v) => {
                    if (!v && !forceDeleteModal.loading) {
                        setForceDeleteModal((prev) => ({ ...prev, open: false }))
                    }
                }}
                footer={[
                    <Button
                        key="cancel"
                        disabled={forceDeleteModal.loading}
                        onClick={() => setForceDeleteModal((prev) => ({ ...prev, open: false }))}
                    >
                        {t('common:cancel', '取消')}
                    </Button>,
                    <Button
                        key="force"
                        variant="danger"
                        loading={forceDeleteModal.loading}
                        onClick={async () => {
                            const img = forceDeleteModal.img
                            if (!img) return
                            setForceDeleteModal((prev) => ({ ...prev, loading: true }))
                            try {
                                await API.dockerRemoveImage(serverId, img.id, true)
                                toast.success(
                                    t('images.deleteSuccess', {
                                        defaultValue: '已删除镜像 [{{name}}]',
                                        name: forceDeleteModal.displayName,
                                    })
                                )
                                setForceDeleteModal((prev) => ({ ...prev, open: false, loading: false }))
                                fetchImages()
                                onMutate?.()
                            } catch (err: any) {
                                toast.error(
                                    t('images.deleteFail', {
                                        defaultValue: '删除镜像失败: {{error}}',
                                        error: err?.message || String(err),
                                    })
                                )
                                setForceDeleteModal((prev) => ({ ...prev, loading: false }))
                            }
                        }}
                    >
                        {t('images.forceDeleteOk', '强制删除 (-f)')}
                    </Button>,
                ]}
                width={460}
                centered
            >
                <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.6 }}>
                    {t('images.forceDeleteContent', {
                        defaultValue: '镜像 [{{name}}] 删除失败（{{error}}），是否使用强制模式 (-f) 删除？',
                        name: forceDeleteModal.displayName,
                        error: forceDeleteModal.errorText,
                    })}
                </div>
            </Modal>

            {/* Inspect 模态框 */}
            <InspectModal
                open={inspectModal.open}
                title={inspectModal.title}
                json={inspectModal.json}
                kind="image"
                onClose={() => setInspectModal({ open: false, title: '', json: '' })}
            />
        </div>
    )
}
