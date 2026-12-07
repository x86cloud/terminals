import { useState, useEffect, useRef, useCallback } from 'react'
import {
    DataTable,
    Inline,
    Tag,
    Button,
    Input,
    Modal,
    InputNumber,
    toast,
    Popconfirm,
    type DataTableColumn,
} from '@/components/ui'
import {
    RotateCw,
    Search,
    RefreshCw,
    Code,
    TrendingUp,
    Trash2,
    Plus,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import K8sResourceYamlModal from './K8sResourceYamlModal'
import type { K8sDeploymentInfo } from '@/types'
import s from './K8sClient.module.less'

interface Props {
    serverId: string
    currentNamespace: string
    initialSearchKw?: string
    refreshSignal?: number
}

const DEFAULT_DEPLOY_TEMPLATE = (namespace: string) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: sample-deployment
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
  labels:
    app: sample-app
spec:
  replicas: 2
  selector:
    matchLabels:
      app: sample-app
  template:
    metadata:
      labels:
        app: sample-app
    spec:
      containers:
      - name: sample-app
        image: nginx:alpine
        ports:
        - containerPort: 80
        resources:
          requests:
            cpu: 100m
            memory: 128Mi
          limits:
            cpu: 500m
            memory: 512Mi
`

export default function DeploymentsTab({ serverId, currentNamespace, initialSearchKw, refreshSignal = 0 }: Props) {
    const { t } = useTranslation(['k8s', 'common'])
    const [deployments, setDeployments] = useState<K8sDeploymentInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [searchKw, setSearchKw] = useState(initialSearchKw || '')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    const reqSeqRef = useRef(0)

    useEffect(() => {
        if (initialSearchKw !== undefined) {
            setSearchKw(initialSearchKw)
            setPage(1)
        }
    }, [initialSearchKw])

    // 扩缩容模态框
    const [scaleModalOpen, setScaleModalOpen] = useState(false)
    const [activeDeploy, setActiveDeploy] = useState<K8sDeploymentInfo | null>(null)
    const [targetReplicas, setTargetReplicas] = useState<number>(1)
    const [scaleLoading, setScaleLoading] = useState(false)

    // YAML 模态框 (查看/编辑/新建)
    const [yamlModalOpen, setYamlModalOpen] = useState(false)
    const [yamlMode, setYamlMode] = useState<'view' | 'edit' | 'create'>('edit')
    const [yamlTarget, setYamlTarget] = useState<{ namespace: string; name: string } | null>(null)

    const fetchDeployments = useCallback(async () => {
        const seq = ++reqSeqRef.current
        setLoading(true)
        try {
            const list = await API.k8sListDeployments(serverId, currentNamespace)
            if (seq !== reqSeqRef.current) return
            setDeployments(list)
        } catch (err: any) {
            if (seq !== reqSeqRef.current) return
            toast.error(t('k8s:deployments.fetchFail', { error: err.message || String(err) }))
        } finally {
            if (seq === reqSeqRef.current) {
                setLoading(false)
            }
        }
    }, [serverId, currentNamespace, t])

    useEffect(() => {
        void fetchDeployments()
    }, [fetchDeployments])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchDeployments()
        }
    }, [refreshSignal, fetchDeployments])

    const handleScale = async () => {
        if (!activeDeploy) return
        setScaleLoading(true)
        try {
            await API.k8sScaleDeployment(serverId, activeDeploy.namespace, activeDeploy.name, targetReplicas)
            setScaleModalOpen(false)
            fetchDeployments()
        } catch (err: any) {
            toast.error(t('k8s:deployments.scaleFail', { error: err.message || String(err) }))
        } finally {
            setScaleLoading(false)
        }
    }

    const handleRestart = async (record: K8sDeploymentInfo) => {
        try {
            await API.k8sRestartDeployment(serverId, record.namespace, record.name)
            fetchDeployments()
        } catch (err: any) {
            toast.error(t('k8s:deployments.restartFail', { error: err.message || String(err) }))
        }
    }

    const handleDeleteDeployment = async (record: K8sDeploymentInfo) => {
        try {
            await API.k8sDeleteDeployment(serverId, record.namespace, record.name)
            fetchDeployments()
        } catch (err: any) {
            toast.error(t('k8s:deployments.deleteFail', { error: err.message || String(err) }))
        }
    }

    const openEditYaml = (record: K8sDeploymentInfo) => {
        setYamlTarget({ namespace: record.namespace, name: record.name })
        setYamlMode('edit')
        setYamlModalOpen(true)
    }

    const openCreateYaml = () => {
        setYamlTarget(null)
        setYamlMode('create')
        setYamlModalOpen(true)
    }

    const filtered = deployments.filter((d) => {
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return (
            d.name.toLowerCase().includes(kw) ||
            d.namespace.toLowerCase().includes(kw) ||
            (d.images && d.images.some((img) => img.toLowerCase().includes(kw)))
        )
    })

    const columns: DataTableColumn<K8sDeploymentInfo>[] = [
        {
            title: t('k8s:deployments.colName'),
            dataIndex: 'name',
            key: 'name',
            render: (name: string, record) => (
                <div>
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{name}</span>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        {t('k8s:deployments.namespaceLabel')} <Tag tone="blue" style={{ fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>{record.namespace}</Tag>
                    </div>
                </div>
            ),
        },
        {
            title: t('k8s:deployments.colStatus'),
            key: 'status',
            width: 140,
            render: (_, record) => {
                const isHealthy = record.readyReplicas === record.replicas && record.replicas > 0
                return (
                    <span className={`${s.statusBadge} ${isHealthy ? s.statusRunning : s.statusPending}`}>
                        {isHealthy && <span className={s.pulseDot} />}
                        <span>{record.readyReplicas} / {record.replicas} Ready</span>
                    </span>
                )
            },
        },
        {
            title: t('k8s:deployments.colStrategy'),
            key: 'strategy',
            width: 120,
            render: (_, record) => <Tag tone="default">{(record as any).strategy || 'RollingUpdate'}</Tag>,
        },
        {
            title: t('k8s:deployments.colImages'),
            dataIndex: 'images',
            key: 'images',
            render: (images: string[]) => (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {(images || []).map((img, idx) => (
                        <span key={idx} className={s.monoText} style={{ fontSize: 11.5, wordBreak: 'break-all' }}>
                            {img}
                        </span>
                    ))}
                </div>
            ),
        },
        {
            title: t('k8s:deployments.colCreatedAt'),
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 160,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{tVal || '-'}</span>
            ),
        },
        {
            title: t('k8s:deployments.colActions'),
            key: 'actions',
            width: 290,
            align: 'right',
            render: (_, record) => (
                <Inline gap={6} justify="flex-end">
                    <Button
                        size="sm"
                        icon={<TrendingUp size={12} />}
                        onClick={() => {
                            setActiveDeploy(record)
                            setTargetReplicas(record.replicas)
                            setScaleModalOpen(true)
                        }}
                    >
                        {t('k8s:deployments.scaleBtn')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:deployments.restartConfirm', { name: record.name })}
                        description={t('k8s:deployments.restartDesc')}
                        confirmText={t('k8s:deployments.confirmRestart')}
                        cancelText={t('common:cancel')}
                        onConfirm={() => handleRestart(record)}
                    >
                        <Button size="sm" icon={<RotateCw size={12} />}>
                            {t('k8s:deployments.restartBtn')}
                        </Button>
                    </Popconfirm>
                    <Button
                        size="sm"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml(record)}
                    >
                        {t('common:edit')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:deployments.deleteConfirm', { name: record.name })}
                        description={t('k8s:deployments.deleteDescDetail', { namespace: record.namespace, defaultValue: `所属命名空间: ${record.namespace}。删除后该应用所属的所有 Pod 副本也将被同时销毁，此操作不可逆。` })}
                        confirmText={t('common:confirm')}
                        cancelText={t('common:cancel')}
                        danger
                        onConfirm={() => handleDeleteDeployment(record)}
                    >
                        <Button size="sm" variant="danger-ghost" icon={<Trash2 size={12} />}>
                            {t('common:delete')}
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
                        placeholder={t('k8s:deployments.searchPlaceholder')}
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
                        variant="primary"
                        icon={<Plus size={13} />}
                        size="sm"
                        onClick={openCreateYaml}
                    >
                        {t('common:create')}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={fetchDeployments}
                    >
                        {t('common:refresh')}
                    </Button>
                </div>
            </div>

            {/* Deployment 表格 */}
            <DataTable
                columns={columns}
                dataSource={filtered}
                rowKey={(r) => `${r.namespace}/${r.name}`}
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
                        return t('common:paginationTotal', { defaultValue: `第 ${from}-${to} 条 / 共 ${total} 条`, from, to, total })
                    },
                    onChange: (p, ps) => {
                        setPage(p)
                        setPageSize(ps)
                    },
                }}
            />

            {/* 扩缩容模态框 */}
            <Modal
                closable={false}
                open={scaleModalOpen}
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <TrendingUp size={16} color="var(--accent)" />
                        <span>{t('k8s:deployments.scaleModalTitleWithName', { name: activeDeploy?.name, defaultValue: `调整副本数量: ${activeDeploy?.name}` })}</span>
                    </div>
                }
                width={420}
                onOpenChange={(v) => { if (!v && !scaleLoading) setScaleModalOpen(false) }}
                footer={
                    <Inline gap={8} justify="flex-end">
                        <Button onClick={() => setScaleModalOpen(false)} disabled={scaleLoading}>
                            {t('common:cancel')}
                        </Button>
                        <Button variant="primary" loading={scaleLoading} onClick={handleScale}>
                            {t('k8s:deployments.scaleSubmit')}
                        </Button>
                    </Inline>
                }
            >
                <div style={{ padding: '12px 0' }}>
                    <div style={{ fontSize: 13, marginBottom: 8, color: 'var(--text-dim)' }}>
                        {t('k8s:deployments.namespaceLabel')} <Tag tone="blue">{activeDeploy?.namespace}</Tag>
                    </div>
                    <div style={{ fontSize: 13, marginBottom: 8 }}>{t('k8s:deployments.scaleTargetLabel')}</div>
                    <InputNumber
                        min={0}
                        max={200}
                        value={targetReplicas}
                        onValueChange={(val) => setTargetReplicas(val ?? 0)}
                        style={{ width: '100%' }}
                    />
                    <div style={{ fontSize: 12, color: 'var(--text-faint)', marginTop: 8 }}>
                        {t('k8s:deployments.scaleZeroTip')}
                    </div>
                </div>
            </Modal>

            {/* YAML 模态框 */}
            <K8sResourceYamlModal
                open={yamlModalOpen}
                onClose={() => {
                    setYamlModalOpen(false)
                    setYamlTarget(null)
                }}
                serverId={serverId}
                kind="Deployment"
                namespace={yamlTarget?.namespace || (currentNamespace !== '_all' ? currentNamespace : 'default')}
                name={yamlTarget?.name || ''}
                mode={yamlMode}
                initialYaml={yamlMode === 'create' ? DEFAULT_DEPLOY_TEMPLATE(currentNamespace) : undefined}
                onSuccess={fetchDeployments}
            />
        </div>
    )
}
