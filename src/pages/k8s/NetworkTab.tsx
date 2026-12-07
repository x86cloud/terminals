import { useState, useEffect, useRef, useCallback } from 'react'
import {
    DataTable,
    Inline,
    Tag,
    Button,
    Input,
    Segmented,
    toast,
    Tooltip,
    Popconfirm,
    type DataTableColumn,
} from '@/components/ui'
import {
    Network,
    Globe,
    Search,
    RefreshCw,
    Copy,
    Code,
    Trash2,
    Plus,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { copyText } from '@/utils'
import K8sResourceYamlModal from './K8sResourceYamlModal'
import type { K8sServiceInfo, K8sIngressInfo } from '@/types'
import s from './K8sClient.module.less'

interface Props {
    serverId: string
    currentNamespace: string
    initialSearchKw?: string
    initialSubTab?: 'service' | 'ingress'
    refreshSignal?: number
}

const DEFAULT_SERVICE_TEMPLATE = (namespace: string) => `apiVersion: v1
kind: Service
metadata:
  name: sample-service
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
  labels:
    app: sample-app
spec:
  type: ClusterIP
  selector:
    app: sample-app
  ports:
  - port: 80
    targetPort: 80
    protocol: TCP
    name: http
`

const DEFAULT_INGRESS_TEMPLATE = (namespace: string) => `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: sample-ingress
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
  annotations:
    nginx.ingress.kubernetes.io/rewrite-target: /
spec:
  ingressClassName: nginx
  rules:
  - host: app.example.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: sample-service
            port:
              number: 80
`

export default function NetworkTab({ serverId, currentNamespace, initialSearchKw, initialSubTab, refreshSignal = 0 }: Props) {
    const { t } = useTranslation(['k8s', 'common'])
    const [subTab, setSubTab] = useState<'service' | 'ingress'>(initialSubTab || 'service')
    const [services, setServices] = useState<K8sServiceInfo[]>([])
    const [ingresses, setIngresses] = useState<K8sIngressInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [searchKw, setSearchKw] = useState(initialSearchKw || '')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    const reqSeqRef = useRef(0)

    useEffect(() => {
        setServices([])
        setIngresses([])
    }, [serverId, currentNamespace])

    useEffect(() => {
        if (initialSearchKw !== undefined) {
            setSearchKw(initialSearchKw)
            setPage(1)
        }
    }, [initialSearchKw])

    useEffect(() => {
        if (initialSubTab) {
            setSubTab(initialSubTab)
        }
    }, [initialSubTab])

    // YAML 模态框 (查看/编辑/新建)
    const [yamlModalOpen, setYamlModalOpen] = useState(false)
    const [yamlKind, setYamlKind] = useState<'Service' | 'Ingress'>('Service')
    const [yamlMode, setYamlMode] = useState<'view' | 'edit' | 'create'>('edit')
    const [yamlTarget, setYamlTarget] = useState<{ namespace: string; name: string } | null>(null)

    const fetchData = useCallback(async () => {
        const seq = ++reqSeqRef.current
        setLoading(true)
        try {
            if (subTab === 'service') {
                const list = await API.k8sListServices(serverId, currentNamespace)
                if (seq !== reqSeqRef.current) return
                setServices(list)
            } else {
                const list = await API.k8sListIngresses(serverId, currentNamespace)
                if (seq !== reqSeqRef.current) return
                setIngresses(list)
            }
        } catch (err: any) {
            if (seq !== reqSeqRef.current) return
            toast.error(t('k8s:network.fetchFail', { error: err.message || String(err) }))
        } finally {
            if (seq === reqSeqRef.current) {
                setLoading(false)
            }
        }
    }, [serverId, currentNamespace, subTab, t])

    useEffect(() => {
        void fetchData()
    }, [fetchData])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchData()
        }
    }, [refreshSignal, fetchData])

    const handleDeleteService = async (record: K8sServiceInfo) => {
        try {
            await API.k8sDeleteService(serverId, record.namespace, record.name)
            fetchData()
        } catch (err: any) {
            toast.error(t('k8s:network.deleteServiceFail', { error: err.message || String(err) }))
        }
    }

    const handleDeleteIngress = async (record: K8sIngressInfo) => {
        try {
            await API.k8sDeleteIngress(serverId, record.namespace, record.name)
            fetchData()
        } catch (err: any) {
            toast.error(t('k8s:network.deleteIngressFail', { error: err.message || String(err) }))
        }
    }

    const openEditYaml = (kind: 'Service' | 'Ingress', namespace: string, name: string) => {
        setYamlKind(kind)
        setYamlTarget({ namespace, name })
        setYamlMode('edit')
        setYamlModalOpen(true)
    }

    const openCreateYaml = (kind: 'Service' | 'Ingress') => {
        setYamlKind(kind)
        setYamlTarget(null)
        setYamlMode('create')
        setYamlModalOpen(true)
    }

    const filteredServices = services.filter((sItem) => {
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return (
            sItem.name.toLowerCase().includes(kw) ||
            sItem.namespace.toLowerCase().includes(kw) ||
            sItem.clusterIp.includes(kw) ||
            sItem.type.toLowerCase().includes(kw)
        )
    })

    const filteredIngresses = ingresses.filter((ing) => {
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return (
            ing.name.toLowerCase().includes(kw) ||
            ing.namespace.toLowerCase().includes(kw) ||
            (ing.hosts && ing.hosts.some((h) => h.toLowerCase().includes(kw)))
        )
    })

    const serviceColumns: DataTableColumn<K8sServiceInfo>[] = [
        {
            title: t('k8s:network.colServiceName'),
            dataIndex: 'name',
            key: 'name',
            render: (name: string) => (
                <Inline gap={8}>
                    <Network size={14} color="var(--accent)" />
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{name}</span>
                    <Tooltip content={t('k8s:network.copyServiceName')}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<Copy size={11} />}
                            onClick={async () => {
                                if (await copyText(name)) {
                                    toast.success(t('k8s:network.copiedServiceName'))
                                }
                            }}
                        />
                    </Tooltip>
                </Inline>
            ),
        },
        {
            title: t('k8s:network.colNamespace'),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag tone="blue">{ns}</Tag>,
        },
        {
            title: t('k8s:network.colType'),
            dataIndex: 'type',
            key: 'type',
            width: 140,
            render: (type: string) => {
                let tone: 'default' | 'primary' | 'warning' | 'success' = 'default'
                if (type === 'ClusterIP') tone = 'primary'
                if (type === 'NodePort') tone = 'warning'
                if (type === 'LoadBalancer') tone = 'success'
                return <Tag tone={tone}>{type}</Tag>
            },
        },
        {
            title: 'Cluster IP',
            dataIndex: 'clusterIp',
            key: 'clusterIp',
            width: 160,
            render: (ip: string) => <span className={s.monoText}>{ip || '-'}</span>,
        },
        {
            title: t('k8s:network.colPorts'),
            dataIndex: 'ports',
            key: 'ports',
            render: (ports: string[]) => (
                <Inline gap={4} wrap>
                    {(ports || []).map((p, idx) => (
                        <Tag key={idx} tone="blue" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                            {p}
                        </Tag>
                    ))}
                </Inline>
            ),
        },
        {
            title: t('k8s:network.colCreatedAt'),
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 160,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{tVal || '-'}</span>
            ),
        },
        {
            title: t('k8s:network.colActions'),
            key: 'actions',
            width: 170,
            align: 'right',
            render: (_, record) => (
                <Inline gap={6} justify="flex-end">
                    <Button
                        size="sm"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml('Service', record.namespace, record.name)}
                    >
                        {t('common:edit')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:network.deleteConfirm', { name: record.name })}
                        description={t('k8s:network.deleteDesc', { namespace: record.namespace })}
                        confirmText={t('common:confirm')}
                        cancelText={t('common:cancel')}
                        danger
                        onConfirm={() => handleDeleteService(record)}
                    >
                        <Button size="sm" variant="danger-ghost" icon={<Trash2 size={12} />}>
                            {t('common:delete')}
                        </Button>
                    </Popconfirm>
                </Inline>
            ),
        },
    ]

    const ingressColumns: DataTableColumn<K8sIngressInfo>[] = [
        {
            title: t('k8s:network.colIngressName'),
            dataIndex: 'name',
            key: 'name',
            render: (name: string) => (
                <Inline gap={8}>
                    <Globe size={14} color="var(--accent)" />
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{name}</span>
                    <Tooltip content={t('k8s:network.copyIngressName')}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<Copy size={11} />}
                            onClick={async () => {
                                if (await copyText(name)) {
                                    toast.success(t('k8s:network.copiedIngressName'))
                                }
                            }}
                        />
                    </Tooltip>
                </Inline>
            ),
        },
        {
            title: t('k8s:network.colNamespace'),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag tone="blue">{ns}</Tag>,
        },
        {
            title: t('k8s:network.colClass'),
            dataIndex: 'ingressClass',
            key: 'ingressClass',
            width: 120,
            render: (cls: string) => <Tag tone="purple">{cls || 'default'}</Tag>,
        },
        {
            title: t('k8s:network.colHosts'),
            dataIndex: 'hosts',
            key: 'hosts',
            render: (hosts: string[]) => (
                <Inline gap={4} wrap>
                    {(hosts || []).map((h, idx) => (
                        <Tag key={idx} tone="orange" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                            {h}
                        </Tag>
                    ))}
                </Inline>
            ),
        },
        {
            title: t('k8s:network.colRules'),
            dataIndex: 'rules',
            key: 'rules',
            render: (rules: string[]) => (
                <div style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)' }}>
                    {(rules || []).map((r, idx) => (
                        <div key={idx} style={{ color: 'var(--text-dim)', marginBottom: 2 }}>
                            {r}
                        </div>
                    ))}
                </div>
            ),
        },
        {
            title: t('k8s:network.colCreatedAt'),
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 160,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{tVal || '-'}</span>
            ),
        },
        {
            title: t('k8s:network.colActions'),
            key: 'actions',
            width: 170,
            align: 'right',
            render: (_, record) => (
                <Inline gap={6} justify="flex-end">
                    <Button
                        size="sm"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml('Ingress', record.namespace, record.name)}
                    >
                        {t('common:edit')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:network.deleteIngressConfirm', { name: record.name })}
                        description={t('k8s:network.deleteIngressDesc', { namespace: record.namespace })}
                        confirmText={t('common:confirm')}
                        cancelText={t('common:cancel')}
                        danger
                        onConfirm={() => handleDeleteIngress(record)}
                    >
                        <Button size="sm" variant="danger-ghost" icon={<Trash2 size={12} />}>
                            {t('common:delete')}
                        </Button>
                    </Popconfirm>
                </Inline>
            ),
        },
    ]

    const paginationConfig = (totalCount: number) => ({
        current: page,
        pageSize: pageSize,
        total: totalCount,
        showSizeChanger: true,
        pageSizeOptions: ['10', '20', '50', '100'],
        showTotal: (total: number) => {
            const from = total === 0 ? 0 : (page - 1) * pageSize + 1
            const to = Math.min(page * pageSize, total)
            return t('common:paginationTotal', { defaultValue: `第 ${from}-${to} 条 / 共 ${total} 条`, from, to, total })
        },
        onChange: (p: number, ps: number) => {
            setPage(p)
            setPageSize(ps)
        },
    })

    return (
        <div>
            {/* 顶部工具栏 */}
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <Segmented
                        size="sm"
                        value={subTab}
                        onValueChange={(v) => {
                            setSubTab(v as 'service' | 'ingress')
                            setPage(1)
                        }}
                        options={[
                            {
                                icon: <Network size={13} />,
                                label: t('k8s:network.servicesTab', { count: services.length }),
                                value: 'service',
                            },
                            {
                                icon: <Globe size={13} />,
                                label: t('k8s:network.ingressTab', { count: ingresses.length }),
                                value: 'ingress',
                            },
                        ]}
                    />

                    <Input
                        placeholder={subTab === 'service' ? t('k8s:network.searchServicePlaceholder') : t('k8s:network.searchIngressPlaceholder')}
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
                        onClick={() => openCreateYaml(subTab === 'service' ? 'Service' : 'Ingress')}
                    >
                        {`${t('common:create')} ${subTab === 'service' ? 'Service' : 'Ingress'}`}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={fetchData}
                    >
                        {t('common:refresh')}
                    </Button>
                </div>
            </div>

            {/* 表格 */}
            {subTab === 'service' ? (
                <DataTable
                    columns={serviceColumns}
                    dataSource={filteredServices}
                    rowKey={(r) => `${r.namespace}/${r.name}`}
                    loading={loading}
                    size="sm"
                    pagination={paginationConfig(filteredServices.length)}
                />
            ) : (
                <DataTable
                    columns={ingressColumns}
                    dataSource={filteredIngresses}
                    rowKey={(r) => `${r.namespace}/${r.name}`}
                    loading={loading}
                    size="sm"
                    pagination={paginationConfig(filteredIngresses.length)}
                />
            )}

            {/* YAML 模态框 */}
            <K8sResourceYamlModal
                open={yamlModalOpen}
                onClose={() => {
                    setYamlModalOpen(false)
                    setYamlTarget(null)
                }}
                serverId={serverId}
                kind={yamlKind}
                namespace={yamlTarget?.namespace || (currentNamespace !== '_all' ? currentNamespace : 'default')}
                name={yamlTarget?.name || ''}
                mode={yamlMode}
                initialYaml={
                    yamlMode === 'create'
                        ? yamlKind === 'Service'
                            ? DEFAULT_SERVICE_TEMPLATE(currentNamespace)
                            : DEFAULT_INGRESS_TEMPLATE(currentNamespace)
                        : undefined
                }
                onSuccess={fetchData}
            />
        </div>
    )
}
