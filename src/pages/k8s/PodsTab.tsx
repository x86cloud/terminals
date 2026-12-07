import { useState, useEffect, useRef, useCallback } from 'react'
import {
    DataTable,
    Inline,
    Tag,
    Button,
    Input,
    Select,
    Drawer,
    toast,
    Popconfirm,
    Tooltip,
    Switch,
    type DataTableColumn,
} from '@/components/ui'
import {
    Box,
    Terminal,
    FileText,
    Trash2,
    Search,
    RefreshCw,
    Copy,
    Code,
    Download,
    Plus,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import K8sResourceYamlModal from './K8sResourceYamlModal'
import ContainerTerminalModal, { ContainerExecTarget } from '@/components/common/ContainerTerminalModal'
import type { K8sPodInfo, K8sContainerSummary } from '@/types'
import { errorMessage, downloadText, copyText } from '@/utils'
import s from './K8sClient.module.less'

interface Props {
    serverId: string
    currentNamespace: string
    initialSearchKw?: string
    refreshSignal?: number
}

const DEFAULT_POD_TEMPLATE = (namespace: string) => `apiVersion: v1
kind: Pod
metadata:
  name: sample-pod
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
  labels:
    app: sample-pod
spec:
  containers:
  - name: main
    image: nginx:alpine
    ports:
    - containerPort: 80
`

export default function PodsTab({ serverId, currentNamespace, initialSearchKw, refreshSignal = 0 }: Props) {
    const { t } = useTranslation(['k8s', 'common', 'docker'])
    const [pods, setPods] = useState<K8sPodInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [searchKw, setSearchKw] = useState(initialSearchKw || '')
    const [statusFilter, setStatusFilter] = useState('ALL')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)

    useEffect(() => {
        if (initialSearchKw !== undefined) {
            setSearchKw(initialSearchKw)
            setPage(1)
        }
    }, [initialSearchKw])

    // 日志抽屉状态
    const [logsDrawerOpen, setLogsDrawerOpen] = useState(false)
    const [activePod, setActivePod] = useState<K8sPodInfo | null>(null)
    const [selectedContainer, setSelectedContainer] = useState('')
    const [logsTail, setLogsTail] = useState(200)
    const [logsTimestamps, setLogsTimestamps] = useState(true)
    const [logsContent, setLogsContent] = useState('')
    const [logsLoading, setLogsLoading] = useState(false)
    const logScrollRef = useRef<HTMLDivElement>(null)
    const reqSeqRef = useRef(0)
    const logSeqRef = useRef(0)

    // YAML 模态框 (查看/编辑/新建)
    const [yamlModalOpen, setYamlModalOpen] = useState(false)
    const [yamlMode, setYamlMode] = useState<'view' | 'edit' | 'create'>('edit')
    const [yamlTarget, setYamlTarget] = useState<{ namespace: string; name: string } | null>(null)

    // 容器交互式终端模态框
    const [termModalOpen, setTermModalOpen] = useState(false)
    const [termTarget, setTermTarget] = useState<ContainerExecTarget | null>(null)

    const openTerminalModal = (pod: K8sPodInfo, container: K8sContainerSummary) => {
        setTermTarget({
            type: 'k8s',
            serverId,
            namespace: pod.namespace,
            podName: pod.name,
            containerName: container.name,
            title: `${pod.name} (${container.name})`,
            image: container.image,
        })
        setTermModalOpen(true)
    }

    const fetchPods = useCallback(async () => {
        const seq = ++reqSeqRef.current
        setLoading(true)
        try {
            const list = await API.k8sListPods(serverId, currentNamespace)
            if (seq !== reqSeqRef.current) return
            setPods(list || [])
        } catch (err: unknown) {
            if (seq !== reqSeqRef.current) return
            toast.error(t('pods.fetchFail', { defaultValue: '获取 Pod 列表失败: {{error}}', error: errorMessage(err) }))
        } finally {
            if (seq === reqSeqRef.current) {
                setLoading(false)
            }
        }
    }, [serverId, currentNamespace, t])

    useEffect(() => {
        void fetchPods()
    }, [fetchPods])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchPods()
        }
    }, [refreshSignal, fetchPods])

    const fetchLogs = async (
        pod: K8sPodInfo,
        container?: string,
        nextTail: number = logsTail,
        nextTimestamps: boolean = logsTimestamps
    ) => {
        const seq = ++logSeqRef.current
        setLogsLoading(true)
        try {
            const cName = container || pod.containers?.[0]?.name || ''
            const text = await API.k8sGetPodLogs(
                serverId,
                pod.namespace,
                pod.name,
                cName,
                nextTail,
                nextTimestamps
            )
            if (seq !== logSeqRef.current) return
            setLogsContent(text || t('docker:containers.noLogs', { defaultValue: '（暂无容器日志输出）' }))
        } catch (err: any) {
            if (seq !== logSeqRef.current) return
            toast.error(t('pods.fetchLogsFail', { defaultValue: '获取日志失败: {{error}}', error: err.message || String(err) }))
            setLogsContent(`${t('common:error', { defaultValue: '错误' })}: ${err.message || String(err)}`)
        } finally {
            if (seq === logSeqRef.current) {
                setLogsLoading(false)
            }
        }
    }

    useEffect(() => {
        if (!logsDrawerOpen || logsLoading) return
        const el = logScrollRef.current
        if (el) {
            el.scrollTop = el.scrollHeight
        }
    }, [logsDrawerOpen, logsLoading, logsContent])

    const openLogsDrawer = (pod: K8sPodInfo, containerName?: string) => {
        setActivePod(pod)
        const targetContainer = containerName || pod.containers?.[0]?.name || ''
        setSelectedContainer(targetContainer)
        setLogsDrawerOpen(true)
        fetchLogs(pod, targetContainer)
    }

    const openEditYaml = (pod: K8sPodInfo) => {
        setYamlTarget({ namespace: pod.namespace, name: pod.name })
        setYamlMode('edit')
        setYamlModalOpen(true)
    }

    const openCreateYaml = () => {
        setYamlTarget(null)
        setYamlMode('create')
        setYamlModalOpen(true)
    }

    const handleDeletePod = async (pod: K8sPodInfo) => {
        try {
            await API.k8sDeletePod(serverId, pod.namespace, pod.name)
            fetchPods()
        } catch (err: any) {
            toast.error(t('pods.deleteFail', { defaultValue: '删除 Pod 失败: {{error}}', error: err.message || String(err) }))
        }
    }

    const filtered = pods.filter((p) => {
        if (statusFilter !== 'ALL') {
            if (statusFilter === 'Running' && p.status !== 'Running') return false
            if (statusFilter === 'Pending' && p.status !== 'Pending') return false
            if (statusFilter === 'Error' && ['Running', 'Pending', 'Succeeded', 'Completed'].includes(p.status)) return false
        }
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return (
            p.name.toLowerCase().includes(kw) ||
            p.namespace.toLowerCase().includes(kw) ||
            (p.ip && p.ip.includes(kw)) ||
            (p.nodeName && p.nodeName.toLowerCase().includes(kw))
        )
    })

    const columns: DataTableColumn<K8sPodInfo>[] = [
        {
            title: t('pods.colPodName', { defaultValue: 'Pod 名称' }),
            dataIndex: 'name',
            key: 'name',
            render: (name: string) => (
                <Inline gap={8}>
                    <Box size={15} color="var(--accent)" />
                    <div>
                        <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>
                            {name}
                        </span>
                        <Tooltip content={t('pods.copyPodName', { defaultValue: '复制 Pod 名称' })}>
                            <Button
                                size="sm"
                                variant="ghost"
                                icon={<Copy size={11} />}
                                style={{ marginLeft: 4 }}
                                onClick={async () => {
                                    if (await copyText(name)) {
                                        toast.success(t('pods.copiedPodName', { defaultValue: '已复制 Pod 名称' }))
                                    }
                                }}
                            />
                        </Tooltip>
                    </div>
                </Inline>
            ),
        },
        {
            title: t('pods.colNamespace', { defaultValue: '命名空间' }),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag tone="blue">{ns}</Tag>,
        },
        {
            title: t('pods.colStatus', { defaultValue: '状态 (Status)' }),
            dataIndex: 'status',
            key: 'status',
            width: 150,
            render: (status: string) => {
                let badgeClass = s.statusDefault
                let isRunning = false
                if (status === 'Running') {
                    badgeClass = s.statusRunning
                    isRunning = true
                } else if (status === 'Pending') {
                    badgeClass = s.statusPending
                } else if (status.includes('BackOff') || status === 'Failed' || status === 'Error') {
                    badgeClass = s.statusFailed
                }
                return (
                    <span className={`${s.statusBadge} ${badgeClass}`}>
                        {isRunning && <span className={s.pulseDot} />}
                        <span>{status}</span>
                    </span>
                )
            },
        },
        {
            title: t('pods.colReady', { defaultValue: '就绪容器' }),
            dataIndex: 'ready',
            key: 'ready',
            width: 100,
            render: (ready: string) => <span className={s.monoText}>{ready}</span>,
        },
        {
            title: t('pods.colRestarts', { defaultValue: '重启次数' }),
            dataIndex: 'restarts',
            key: 'restarts',
            width: 100,
            render: (restarts: number) => (
                <span
                    className={s.monoText}
                    style={{ color: restarts > 0 ? 'var(--danger)' : 'var(--text-dim)' }}
                >
                    {restarts}
                </span>
            ),
        },
        {
            title: t('pods.ip', { defaultValue: 'IP 地址' }),
            dataIndex: 'ip',
            key: 'ip',
            width: 130,
            render: (ip: string) => <span className={s.monoText}>{ip || '-'}</span>,
        },
        {
            title: t('pods.colHost', { defaultValue: '运行主机' }),
            dataIndex: 'nodeName',
            key: 'nodeName',
            width: 160,
            render: (nodeName: string, record) => (
                <div>
                    <span style={{ fontWeight: 500, fontSize: 12.5, color: 'var(--text)' }}>
                        {nodeName || '-'}
                    </span>
                    {record.hostIp && record.hostIp !== nodeName && (
                        <div style={{ fontSize: 11, color: 'var(--text-dim)', fontFamily: 'var(--font-mono)' }}>
                            {record.hostIp}
                        </div>
                    )}
                </div>
            ),
        },
        {
            title: t('pods.colAge', { defaultValue: '存活时间' }),
            dataIndex: 'age',
            key: 'age',
            width: 100,
            render: (age: string, record) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }} title={record.createdAt}>
                    {age}
                </span>
            ),
        },
        {
            title: t('pods.colActions', { defaultValue: '操作' }),
            key: 'actions',
            width: 250,
            align: 'right',
            render: (_, record) => (
                <Inline gap={6} justify="flex-end">
                    <Button
                        size="sm"
                        icon={<FileText size={12} />}
                        onClick={() => openLogsDrawer(record)}
                    >
                        {t('pods.logsBtn', { defaultValue: '日志' })}
                    </Button>
                    <Button
                        size="sm"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml(record)}
                    >
                        {t('common:edit', { defaultValue: '编辑' })}
                    </Button>
                    <Popconfirm
                        title={t('pods.deleteConfirm', { defaultValue: '确定删除 Pod [{{name}}] 吗？', name: record.name })}
                        description={t('pods.deleteDesc', { defaultValue: '删除后，如果该 Pod 由 Deployment 或 DaemonSet 管理，控制器将自动创建新的副本。' })}
                        confirmText={t('common:confirm', { defaultValue: '确认删除' })}
                        cancelText={t('common:cancel', { defaultValue: '取消' })}
                        danger
                        onConfirm={() => handleDeletePod(record)}
                    >
                        <Button
                            size="sm"
                            variant="danger-ghost"
                            icon={<Trash2 size={12} />}
                        >
                            {t('pods.deleteBtn', { defaultValue: '删除' })}
                        </Button>
                    </Popconfirm>
                </Inline>
            ),
        },
    ]

    return (
        <div>
            {/* 顶部工具栏 */}
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <Input
                        placeholder={t('pods.searchPlaceholder', { defaultValue: '搜索 Pod 名称 / 镜像 / 节点...' })}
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

                    <Select
                        size="sm"
                        value={statusFilter}
                        onValueChange={(val) => {
                            setStatusFilter(val)
                            setPage(1)
                        }}
                        style={{ width: 120 }}
                        options={[
                            { label: t('common:allStatus', { defaultValue: '全部状态' }), value: 'ALL' },
                            { label: 'Running', value: 'Running' },
                            { label: 'Pending', value: 'Pending' },
                            { label: t('common:errorOrAbnormal', { defaultValue: '异常/错误' }), value: 'Error' },
                        ]}
                    />
                </div>

                <div className={s.toolbarRight}>
                    <Button
                        variant="primary"
                        icon={<Plus size={13} />}
                        size="sm"
                        onClick={openCreateYaml}
                    >
                        {t('common:create', { defaultValue: '新建' })}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={fetchPods}
                    >
                        {t('common:refresh', { defaultValue: '刷新' })}
                    </Button>
                </div>
            </div>

            {/* Pod 表格 */}
            <DataTable
                columns={columns}
                dataSource={filtered}
                rowKey={(r) => `${r.namespace}/${r.name}`}
                loading={loading}
                size="sm"
                expandable={{
                    expandedRowRender: (record: K8sPodInfo) => {
                        const containers = record.containers || []
                        if (containers.length === 0) {
                            return (
                                <div style={{ padding: '8px 16px', color: 'var(--text-dim)', fontSize: 12 }}>
                                    {t('common:noData', { defaultValue: '暂无容器详细信息' })}
                                </div>
                            )
                        }
                        return (
                            <div className={s.expandedContainerBox}>
                                <div className={s.expandedHeader}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                        <Box size={13} color="var(--accent)" />
                                        <span>Containers ({containers.length})</span>
                                    </div>
                                </div>
                                <DataTable
                                    size="sm"
                                    pagination={false}
                                    rowKey="name"
                                    dataSource={containers}
                                    columns={[
                                        {
                                            title: t('docker:containers.colName', { defaultValue: '容器名称' }),
                                            dataIndex: 'name',
                                            key: 'name',
                                            width: 200,
                                            render: (name: string, c: K8sContainerSummary) => (
                                                <Inline gap={6}>
                                                    <span style={{ fontWeight: 600, fontSize: 12.5, color: 'var(--text)' }}>
                                                        {name}
                                                    </span>
                                                    {c.isInit && (
                                                        <Tag tone="purple" style={{ fontSize: 10, lineHeight: '16px', padding: '0 4px', margin: 0 }}>
                                                            Init
                                                        </Tag>
                                                    )}
                                                </Inline>
                                            ),
                                        },
                                        {
                                            title: t('docker:containers.colImage', { defaultValue: '容器镜像 (Image)' }),
                                            dataIndex: 'image',
                                            key: 'image',
                                            render: (img: string) => (
                                                <Inline gap={6}>
                                                    <span className={s.monoText} style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                                                        {img}
                                                    </span>
                                                    <Tooltip content={t('docker:images.copyName', { defaultValue: '复制镜像名称' })} >
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            icon={<Copy size={11} />}
                                                            onClick={async () => {
                                                                if (await copyText(img)) {
                                                                    toast.success(t('docker:images.copiedName', { defaultValue: '已复制镜像名称' }))
                                                                }
                                                            }}
                                                        />
                                                    </Tooltip>
                                                </Inline>
                                            ),
                                        },
                                        {
                                            title: t('docker:containers.colState', { defaultValue: '状态' }),
                                            dataIndex: 'state',
                                            key: 'state',
                                            width: 140,
                                            render: (st: string, c: K8sContainerSummary) => {
                                                if (st === 'running') return <Tag tone="success">Running</Tag>
                                                if (st === 'waiting') return <Tag tone="warning">{c.reason || 'Waiting'}</Tag>
                                                if (st === 'terminated') return <Tag tone="default">{c.reason || 'Terminated'}</Tag>
                                                return <Tag>{st || 'Unknown'}</Tag>
                                            },
                                        },
                                        {
                                            title: t('pods.colReady', { defaultValue: '就绪 (Ready)' }),
                                            dataIndex: 'ready',
                                            key: 'ready',
                                            width: 100,
                                            render: (ready: boolean) => (
                                                <Tag tone={ready ? 'green' : 'default'}>
                                                    {ready ? 'Ready' : 'Not Ready'}
                                                </Tag>
                                            ),
                                        },
                                        {
                                            title: t('pods.restarts', { defaultValue: '重启' }),
                                            dataIndex: 'restartCount',
                                            key: 'restartCount',
                                            width: 80,
                                            render: (count: number) => (
                                                <span
                                                    className={s.monoText}
                                                    style={{ color: count > 0 ? 'var(--danger)' : 'var(--text-dim)' }}
                                                >
                                                    {count}
                                                </span>
                                            ),
                                        },
                                        {
                                            title: t('common:action', { defaultValue: '操作' }),
                                            key: 'cActions',
                                            width: 160,
                                            align: 'right',
                                            render: (_, c: K8sContainerSummary) => {
                                                const isRunning = c.state?.toLowerCase() === 'running'
                                                return (
                                                    <Inline gap={6} justify="flex-end">
                                                        <Button
                                                            size="sm"
                                                            disabled={!isRunning}
                                                            icon={<Terminal size={12} />}
                                                            onClick={() => openTerminalModal(record, c)}
                                                            title={isRunning ? t('pods.enterTermTip', { defaultValue: '进入容器交互式终端 (/bin/sh)' }) : t('pods.runningOnlyTermTip', { defaultValue: '仅 Running 状态容器支持终端连接' })}
                                                        >
                                                            {t('pods.termBtn', { defaultValue: '终端' })}
                                                        </Button>
                                                        <Button
                                                            size="sm"
                                                            icon={<FileText size={12} />}
                                                            onClick={() => openLogsDrawer(record, c.name)}
                                                            title={t('pods.viewLogsTip', { defaultValue: '查看该容器运行日志' })}
                                                        >
                                                            {t('pods.logsBtn', { defaultValue: '日志' })}
                                                        </Button>
                                                    </Inline>
                                                )
                                            },
                                        },
                                    ]}
                                />
                            </div>
                        )
                    },
                    rowExpandable: (record) => (record.containers?.length ?? 0) > 0,
                }}
                pagination={{
                    current: page,
                    pageSize: pageSize,
                    total: filtered.length,
                    showSizeChanger: true,
                    pageSizeOptions: ['10', '20', '50', '100'],
                    showTotal: (total) => {
                        const from = total === 0 ? 0 : (page - 1) * pageSize + 1
                        const to = Math.min(page * pageSize, total)
                        return t('common:paginationTotal', { defaultValue: `第 ${from}-${to} 条 / 共 ${total} 条`, from, to, total })
                    },
                    onChange: (p, ps) => {
                        setPage(p)
                        setPageSize(ps)
                    },
                }}
            />

            {/* 日志抽屉 */}
            <Drawer
                open={logsDrawerOpen}
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <FileText size={16} color="var(--accent)" />
                        <span>{t('pods.logDrawerTitle', { defaultValue: 'Pod 日志: {{name}}', name: activePod?.name || '' })}</span>
                    </div>
                }
                size={820}
                onOpenChange={(v) => { if (!v) setLogsDrawerOpen(false) }}
                destroyOnClose
                headerExtra={
                    <Inline gap={10}>
                        {activePod && activePod.containers && activePod.containers.length > 1 && (
                            <Select
                                size="sm"
                                value={selectedContainer}
                                onValueChange={(c) => {
                                    setSelectedContainer(c)
                                    if (activePod) fetchLogs(activePod, c)
                                }}
                                style={{ width: 160 }}
                                options={activePod.containers.map((c) => ({
                                    label: c.isInit ? `[Init] ${c.name}` : `${t('common:container', { defaultValue: '容器' })}: ${c.name}`,
                                    value: c.name,
                                }))}
                            />
                        )}

                        <Select
                            size="sm"
                            value={logsTail}
                            onValueChange={(tVal) => {
                                setLogsTail(tVal)
                                if (activePod) void fetchLogs(activePod, selectedContainer, tVal, logsTimestamps)
                            }}
                            style={{ width: 110 }}
                            options={[
                                { label: t('pods.logLines100', { defaultValue: '最近 100 行' }), value: 100 },
                                { label: t('pods.logLines200', { defaultValue: '最近 200 行' }), value: 200 },
                                { label: t('pods.logLines500', { defaultValue: '最近 500 行' }), value: 500 },
                                { label: t('pods.logLines1000', { defaultValue: '最近 1000 行' }), value: 1000 },
                            ]}
                        />

                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Switch
                                size="sm"
                                checked={logsTimestamps}
                                onCheckedChange={(checked) => {
                                    setLogsTimestamps(checked)
                                    if (activePod) void fetchLogs(activePod, selectedContainer, logsTail, checked)
                                }}
                            />
                            <span style={{ fontSize: 12 }}>{t('pods.timestamps', { defaultValue: '时间戳' })}</span>
                        </div>

                        <Button
                            size="sm"
                            icon={<RefreshCw size={12} className={logsLoading ? 'animate-spin' : ''} />}
                            onClick={() => activePod && fetchLogs(activePod, selectedContainer)}
                        >
                            {t('common:refresh', { defaultValue: '刷新' })}
                        </Button>

                        <Button
                            size="sm"
                            icon={<Copy size={12} />}
                            onClick={async () => {
                                if (await copyText(logsContent)) {
                                    toast.success(t('pods.copiedLogs', { defaultValue: '已复制日志' }))
                                }
                            }}
                        >
                            {t('pods.copyLogs', { defaultValue: '复制' })}
                        </Button>

                        <Button
                            size="sm"
                            icon={<Download size={12} />}
                            onClick={() => {
                                downloadText(`${activePod?.name}_${selectedContainer || 'log'}.log`, logsContent)
                            }}
                        >
                            {t('common:export', { defaultValue: '导出' })}
                        </Button>
                    </Inline>
                }
            >
                <div className={s.logTerminal} ref={logScrollRef}>
                    {logsLoading ? t('common:loading', { defaultValue: '正在加载日志...' }) : logsContent}
                </div>
            </Drawer>

            {/* YAML 模态框 */}
            <K8sResourceYamlModal
                open={yamlModalOpen}
                onClose={() => {
                    setYamlModalOpen(false)
                    setYamlTarget(null)
                }}
                serverId={serverId}
                kind="Pod"
                namespace={yamlTarget?.namespace || (currentNamespace !== '_all' ? currentNamespace : 'default')}
                name={yamlTarget?.name || ''}
                mode={yamlMode}
                initialYaml={yamlMode === 'create' ? DEFAULT_POD_TEMPLATE(currentNamespace) : undefined}
                onSuccess={fetchPods}
            />

            {/* 统一容器交互式终端模态框 */}
            <ContainerTerminalModal
                open={termModalOpen}
                onClose={() => {
                    setTermModalOpen(false)
                    setTermTarget(null)
                }}
                target={termTarget}
            />
        </div>
    )
}
