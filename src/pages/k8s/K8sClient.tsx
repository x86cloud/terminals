import { useState, useEffect, useRef, useCallback } from 'react'
import { Segmented, Inline, Select, Button, Modal, Input, Popconfirm, Tooltip, toast } from '@/components/ui'
import {
    Activity,
    Layers,
    Box,
    Sliders,
    Network,
    HardDrive,
    Code,
    RefreshCw,
    Plus,
    Trash2,
} from 'lucide-react'
import ClientIcon from '@/components/ClientIcon'
import { API, subscribe } from '@/api'
import { useTranslation } from 'react-i18next'
import type { K8sSessionInfo, K8sOverview, K8sNamespaceInfo } from '@/types'
import OverviewTab from './OverviewTab'
import PodsTab from './PodsTab'
import DeploymentsTab from './DeploymentsTab'
import NetworkTab from './NetworkTab'
import ConfigStorageTab from './ConfigStorageTab'
import YamlTab from './YamlTab'
import s from './K8sClient.module.less'

interface Props {
    session: K8sSessionInfo
    active?: boolean
}

export default function K8sClient({ session, active = true }: Props) {
    const { t } = useTranslation(['k8s', 'common'])
    const [activeTab, setActiveTab] = useState<string>('overview')
    const [overview, setOverview] = useState<K8sOverview | null>(null)
    const [namespaces, setNamespaces] = useState<K8sNamespaceInfo[]>([])
    const [currentNamespace, setCurrentNamespace] = useState<string>(session.namespace || '_all')
    const [loading, setLoading] = useState(false)
    const [pingMs, setPingMs] = useState<number | null>(null)
    const [refreshSignal, setRefreshSignal] = useState(0)

    const reqSeqRef = useRef(0)
    const activeRef = useRef(active)
    activeRef.current = active
    const dirtyRef = useRef(false)

    // 跨 Tab 资源定位搜索词及子 Tab 状态
    const [targetFilters, setTargetFilters] = useState<{
        deployments?: string
        pods?: string
        network?: { kw: string; subTab?: 'service' | 'ingress' }
        config?: { kw: string; subTab?: 'configmap' | 'secret' | 'pvc' }
    }>({})

    const handleNavigateToResource = (kind: string, name: string, targetNamespace?: string) => {
        const k = (kind || '').trim().toLowerCase()
        if (targetNamespace && targetNamespace !== '_all') {
            setCurrentNamespace(targetNamespace)
        }

        if (['deployment', 'statefulset', 'daemonset', 'replicaset'].includes(k)) {
            setTargetFilters((prev) => ({ ...prev, deployments: name }))
            setActiveTab('deployments')
        } else if (k === 'pod') {
            setTargetFilters((prev) => ({ ...prev, pods: name }))
            setActiveTab('pods')
        } else if (k === 'service') {
            setTargetFilters((prev) => ({ ...prev, network: { kw: name, subTab: 'service' } }))
            setActiveTab('network')
        } else if (k === 'ingress') {
            setTargetFilters((prev) => ({ ...prev, network: { kw: name, subTab: 'ingress' } }))
            setActiveTab('network')
        } else if (k === 'configmap') {
            setTargetFilters((prev) => ({ ...prev, config: { kw: name, subTab: 'configmap' } }))
            setActiveTab('config')
        } else if (k === 'secret') {
            setTargetFilters((prev) => ({ ...prev, config: { kw: name, subTab: 'secret' } }))
            setActiveTab('config')
        } else if (['persistentvolumeclaim', 'pvc'].includes(k)) {
            setTargetFilters((prev) => ({ ...prev, config: { kw: name, subTab: 'pvc' } }))
            setActiveTab('config')
        } else {
            setTargetFilters((prev) => ({ ...prev, deployments: name }))
            setActiveTab('deployments')
        }
    }

    // 新建命名空间模态框
    const [createNsModalOpen, setCreateNsModalOpen] = useState(false)
    const [newNsName, setNewNsName] = useState('')
    const [createNsLoading, setCreateNsLoading] = useState(false)

    const fetchOverviewAndNs = useCallback(async () => {
        const seq = ++reqSeqRef.current
        setLoading(true)
        const t0 = performance.now()
        try {
            const [ov, nsList] = await Promise.all([
                API.k8sGetOverview(session.serverId),
                API.k8sListNamespaces(session.serverId),
            ])
            if (seq !== reqSeqRef.current) return
            setOverview(ov)
            setNamespaces(nsList)
            if (ov.errors?.length) {
                toast.warning(
                    t('client.overviewPartialFail', {
                        defaultValue: '部分集群概览信息获取失败: {{error}}',
                        error: ov.errors.join('; '),
                    })
                )
            }
            const t1 = performance.now()
            setPingMs(Math.round(t1 - t0))
        } catch (err: any) {
            if (seq !== reqSeqRef.current) return
            toast.error(t('client.connectFail', { defaultValue: '连接 K8s API Server 失败: {{error}}', error: err.message || String(err) }))
        } finally {
            if (seq === reqSeqRef.current) {
                setLoading(false)
            }
        }
    }, [session.serverId, t])

    const handleGlobalRefresh = useCallback(() => {
        void fetchOverviewAndNs()
        setRefreshSignal((n) => n + 1)
    }, [fetchOverviewAndNs])

    const handleCreateNamespace = async () => {
        const trimmed = newNsName.trim()
        if (!trimmed) {
            toast.warning(t('enterNsName', '请输入命名空间名称'))
            return
        }
        setCreateNsLoading(true)
        try {
            await API.k8sCreateNamespace(session.serverId, trimmed)
            setCreateNsModalOpen(false)
            setNewNsName('')
            await fetchOverviewAndNs()
            setCurrentNamespace(trimmed)
        } catch (err: any) {
            toast.error(t('client.createNsFail', { defaultValue: '创建命名空间失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setCreateNsLoading(false)
        }
    }

    const handleDeleteCurrentNamespace = async () => {
        if (currentNamespace === '_all') return
        try {
            await API.k8sDeleteNamespace(session.serverId, currentNamespace)
            setCurrentNamespace('_all')
            await fetchOverviewAndNs()
        } catch (err: any) {
            toast.error(t('client.deleteNsFail', { defaultValue: '删除命名空间失败: {{error}}', error: err.message || String(err) }))
        }
    }

    const isSystemNs = (ns: string) =>
        ns === '_all' || ns === 'default' || ns === 'kube-system' || ns === 'kube-public' || ns === 'kube-node-lease'

    useEffect(() => {
        void fetchOverviewAndNs()
    }, [fetchOverviewAndNs])

    useEffect(() => {
        if (active && dirtyRef.current) {
            dirtyRef.current = false
            handleGlobalRefresh()
        }
    }, [active, handleGlobalRefresh])

    useEffect(() => {
        return subscribe('k8s:mutate', (payload: { serverId?: string } | undefined) => {
            if (!payload?.serverId || payload.serverId === session.serverId) {
                if (!activeRef.current) {
                    dirtyRef.current = true
                    return
                }
                handleGlobalRefresh()
            }
        })
    }, [session.serverId, handleGlobalRefresh])

    const tabOptions = [
        {
            icon: <Activity size={14} />,
            label: t('tabs.overview', '概览'),
            value: 'overview',
        },
        {
            icon: <Box size={14} />,
            label: `Pods (${overview?.podsTotal ?? 0})`,
            value: 'pods',
        },
        {
            icon: <Sliders size={14} />,
            label: `Deployments (${overview?.deploymentsTotal ?? 0})`,
            value: 'deployments',
        },
        {
            icon: <Network size={14} />,
            label: `${t('tabs.network', '服务 & 路由')} (${overview?.servicesTotal ?? 0})`,
            value: 'network',
        },
        {
            icon: <HardDrive size={14} />,
            label: t('tabs.storage', '配置 & 存储'),
            value: 'config',
        },
        {
            icon: <Code size={14} />,
            label: t('tabs.yaml', 'YAML 编排'),
            value: 'yaml',
        },
    ]

    return (
        <div className={s.k8sWorkspace}>
            {/* 顶栏 */}
            <div className={s.headerBar}>
                <div className={s.headerLeft}>
                    <div className={s.titleArea} title={session.apiServer || session.title}>
                        <ClientIcon kind="k8s" size={22} />
                        <span className={s.titleText}>{session.title || session.apiServer || t('client.clusterDefaultTitle', { defaultValue: 'Kubernetes 集群' })}</span>
                        <div className={s.statusBadge} title={session.apiServer || t('client.connected', { defaultValue: '已连接' })}>
                            <span className={s.onlineDot} />
                            {pingMs !== null && <span>{pingMs}ms</span>}
                        </div>
                    </div>

                    {/* 全局 Namespace 选择器 */}
                    <div className={s.nsSelector}>
                        <Layers size={14} color="var(--text-dim)" />
                        <Select
                            size="sm"
                            value={currentNamespace}
                            onValueChange={(ns) => setCurrentNamespace(ns)}
                            style={{ width: 140 }}
                            placeholder={t('pods.namespace', '选择 Namespace')}
                            options={[
                                { label: `All Namespaces (${t('allNamespaces', '全量')})`, value: '_all' },
                                ...namespaces.map((ns) => ({
                                    label: ns.name,
                                    value: ns.name,
                                })),
                            ]}
                            searchable
                        />
                        <Tooltip content={t('createNs', '新建命名空间')}>
                            <Button
                                size="sm"
                                icon={<Plus size={12} />}
                                onClick={() => setCreateNsModalOpen(true)}
                            />
                        </Tooltip>
                        {!isSystemNs(currentNamespace) && (
                            <Popconfirm
                                title={t('deleteNsConfirm', { name: currentNamespace, defaultValue: `确定删除命名空间 [${currentNamespace}] 吗？` })}
                                description={t('deleteNsDesc', '删除命名空间将级联清理该命名空间下的所有 Pod、Deployment、Service 及配置，此操作不可逆！')}
                                confirmText={t('deleteNsBtn', '确认删除')}
                                cancelText={t('common:cancel', { defaultValue: '取消' })}
                                danger
                                onConfirm={handleDeleteCurrentNamespace}
                            >
                                <Tooltip content={`${t('deleteNsBtn', '删除命名空间')} [${currentNamespace}]`}>
                                    <Button
                                        size="sm"
                                        variant="danger-ghost"
                                        icon={<Trash2 size={12} />}
                                    />
                                </Tooltip>
                            </Popconfirm>
                        )}
                    </div>
                </div>

                <div className={s.headerRight}>
                    <Segmented
                        size="sm"
                        value={activeTab}
                        onValueChange={(val) => setActiveTab(val)}
                        options={tabOptions}
                    />

                    <Tooltip content={t('refreshClusterTip', '刷新集群状态与命名空间')}>
                        <Button
                            icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                            size="sm"
                            onClick={handleGlobalRefresh}
                        />
                    </Tooltip>
                </div>
            </div>

            {/* 内容区 */}
            <div className={s.tabContent}>
                {activeTab === 'overview' && (
                    <OverviewTab
                        serverId={session.serverId}
                        overview={overview}
                        loading={loading}
                        refreshSignal={refreshSignal}
                        onRefresh={handleGlobalRefresh}
                    />
                )}

                {activeTab === 'pods' && (
                    <PodsTab
                        serverId={session.serverId}
                        currentNamespace={currentNamespace}
                        initialSearchKw={targetFilters.pods}
                        refreshSignal={refreshSignal}
                    />
                )}

                {activeTab === 'deployments' && (
                    <DeploymentsTab
                        serverId={session.serverId}
                        currentNamespace={currentNamespace}
                        initialSearchKw={targetFilters.deployments}
                        refreshSignal={refreshSignal}
                    />
                )}

                {activeTab === 'network' && (
                    <NetworkTab
                        serverId={session.serverId}
                        currentNamespace={currentNamespace}
                        initialSearchKw={targetFilters.network?.kw}
                        initialSubTab={targetFilters.network?.subTab}
                        refreshSignal={refreshSignal}
                    />
                )}

                {activeTab === 'config' && (
                    <ConfigStorageTab
                        serverId={session.serverId}
                        currentNamespace={currentNamespace}
                        initialSearchKw={targetFilters.config?.kw}
                        initialSubTab={targetFilters.config?.subTab}
                        refreshSignal={refreshSignal}
                    />
                )}

                {activeTab === 'yaml' && (
                    <YamlTab
                        serverId={session.serverId}
                        currentNamespace={currentNamespace}
                        active={active}
                        refreshSignal={refreshSignal}
                        onNavigateToResource={handleNavigateToResource}
                    />
                )}
            </div>

            {/* 新建命名空间模态框 */}
            <Modal
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Layers size={16} color="var(--accent)" />
                        <span>{t('createNsTitle', '新建 Kubernetes 命名空间')}</span>
                    </div>
                }
                open={createNsModalOpen}
                onOpenChange={(v) => {
                    if (!v && !createNsLoading) {
                        setCreateNsModalOpen(false)
                        setNewNsName('')
                    }
                }}
                footer={
                    <Inline gap={8} justify="flex-end">
                        <Button
                            onClick={() => {
                                setCreateNsModalOpen(false)
                                setNewNsName('')
                            }}
                            disabled={createNsLoading}
                        >
                            {t('common:cancel', { defaultValue: '取消' })}
                        </Button>
                        <Button
                            variant="primary"
                            loading={createNsLoading}
                            onClick={handleCreateNamespace}
                        >
                            {t('createNs', '创建命名空间')}
                        </Button>
                    </Inline>
                }
                width={420}
            >
                <div style={{ padding: '12px 0' }}>
                    <div style={{ marginBottom: 8, fontSize: 13 }}>{t('nsNameLabel', '命名空间名称 (Namespace Name):')}</div>
                    <Input
                        placeholder={t('nsNamePlaceholder', '例如: dev, test, staging-01')}
                        value={newNsName}
                        onChange={(e) => setNewNsName(e.target.value)}
                        onPressEnter={handleCreateNamespace}
                        autoFocus
                    />
                    <div style={{ fontSize: 12, color: 'var(--text-faint)', marginTop: 8 }}>
                        {t('nsRfcHint', '提示：命名空间名称需符合 RFC 1123 规范（小写字母、数字与中划线 - 组合）。')}
                    </div>
                </div>
            </Modal>
        </div>
    )
}
