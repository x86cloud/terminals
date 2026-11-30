import { useState, useEffect, useRef, useCallback } from 'react'
import {
    Table,
    Space,
    Tag,
    Button,
    Input,
    Segmented,
    App,
    Tooltip,
    Popconfirm,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import {
    FileCode,
    Lock,
    HardDrive,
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
import type { K8sConfigMapInfo, K8sSecretInfo, K8sPVCInfo } from '@/types'
import s from './K8sClient.module.less'

interface Props {
    serverId: string
    currentNamespace: string
    initialSearchKw?: string
    initialSubTab?: 'configmap' | 'secret' | 'pvc'
    refreshSignal?: number
}

const DEFAULT_CONFIGMAP_TEMPLATE = (namespace: string) => `apiVersion: v1
kind: ConfigMap
metadata:
  name: sample-config
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
data:
  APP_ENV: "production"
  DATABASE_URL: "mysql://user:pass@host:3306/db"
  config.json: |
    {
      "debug": false,
      "port": 8080
    }
`

const DEFAULT_SECRET_TEMPLATE = (namespace: string) => `apiVersion: v1
kind: Secret
metadata:
  name: sample-secret
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
type: Opaque
stringData:
  DB_PASSWORD: "YourSecretPassword123!"
  API_KEY: "sk-abcdef123456"
`

const DEFAULT_PVC_TEMPLATE = (namespace: string) => `apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: sample-pvc
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 10Gi
  # storageClassName: standard
`

export default function ConfigStorageTab({ serverId, currentNamespace, initialSearchKw, initialSubTab, refreshSignal = 0 }: Props) {
    const { t } = useTranslation(['k8s', 'common'])
    const { message } = App.useApp()
    const [subTab, setSubTab] = useState<'configmap' | 'secret' | 'pvc'>(initialSubTab || 'configmap')
    const [configMaps, setConfigMaps] = useState<K8sConfigMapInfo[]>([])
    const [secrets, setSecrets] = useState<K8sSecretInfo[]>([])
    const [pvcs, setPvcs] = useState<K8sPVCInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [searchKw, setSearchKw] = useState(initialSearchKw || '')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    const reqSeqRef = useRef(0)

    useEffect(() => {
        setConfigMaps([])
        setSecrets([])
        setPvcs([])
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
    const [yamlKind, setYamlKind] = useState<'ConfigMap' | 'Secret' | 'PersistentVolumeClaim'>('ConfigMap')
    const [yamlMode, setYamlMode] = useState<'view' | 'edit' | 'create'>('edit')
    const [yamlTarget, setYamlTarget] = useState<{ namespace: string; name: string } | null>(null)

    const fetchData = useCallback(async () => {
        const seq = ++reqSeqRef.current
        setLoading(true)
        try {
            if (subTab === 'configmap') {
                const list = await API.k8sListConfigMaps(serverId, currentNamespace)
                if (seq !== reqSeqRef.current) return
                setConfigMaps(list)
            } else if (subTab === 'secret') {
                const list = await API.k8sListSecrets(serverId, currentNamespace)
                if (seq !== reqSeqRef.current) return
                setSecrets(list)
            } else {
                const list = await API.k8sListPVCs(serverId, currentNamespace)
                if (seq !== reqSeqRef.current) return
                setPvcs(list)
            }
        } catch (err: any) {
            if (seq !== reqSeqRef.current) return
            message.error(t('k8s:storage.fetchFail', { error: err.message || String(err) }))
        } finally {
            if (seq === reqSeqRef.current) {
                setLoading(false)
            }
        }
    }, [serverId, currentNamespace, subTab, message, t])

    useEffect(() => {
        void fetchData()
    }, [fetchData])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchData()
        }
    }, [refreshSignal, fetchData])

    const handleDeleteConfigMap = async (record: K8sConfigMapInfo) => {
        try {
            await API.k8sDeleteConfigMap(serverId, record.namespace, record.name)
            fetchData()
        } catch (err: any) {
            message.error(t('k8s:storage.deleteConfigMapFail', { error: err.message || String(err) }))
        }
    }

    const handleDeleteSecret = async (record: K8sSecretInfo) => {
        try {
            await API.k8sDeleteSecret(serverId, record.namespace, record.name)
            fetchData()
        } catch (err: any) {
            message.error(t('k8s:storage.deleteSecretFail', { error: err.message || String(err) }))
        }
    }

    const handleDeletePVC = async (record: K8sPVCInfo) => {
        try {
            await API.k8sDeletePVC(serverId, record.namespace, record.name)
            fetchData()
        } catch (err: any) {
            message.error(t('k8s:storage.deletePvcFail', { error: err.message || String(err) }))
        }
    }

    const openEditYaml = (kind: 'ConfigMap' | 'Secret' | 'PersistentVolumeClaim', namespace: string, name: string) => {
        setYamlKind(kind)
        setYamlTarget({ namespace, name })
        setYamlMode('edit')
        setYamlModalOpen(true)
    }

    const openCreateYaml = (kind: 'ConfigMap' | 'Secret' | 'PersistentVolumeClaim') => {
        setYamlKind(kind)
        setYamlTarget(null)
        setYamlMode('create')
        setYamlModalOpen(true)
    }

    const filteredConfigMaps = configMaps.filter((cm) => {
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return cm.name.toLowerCase().includes(kw) || cm.namespace.toLowerCase().includes(kw)
    })

    const filteredSecrets = secrets.filter((sec) => {
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return sec.name.toLowerCase().includes(kw) || sec.namespace.toLowerCase().includes(kw) || sec.type.toLowerCase().includes(kw)
    })

    const filteredPvcs = pvcs.filter((pvc) => {
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        return pvc.name.toLowerCase().includes(kw) || pvc.namespace.toLowerCase().includes(kw) || (pvc.storageClass && pvc.storageClass.toLowerCase().includes(kw))
    })

    const cmColumns: ColumnsType<K8sConfigMapInfo> = [
        {
            title: t('k8s:storage.colConfigName'),
            dataIndex: 'name',
            key: 'name',
            render: (name: string, record) => (
                <Space size={8}>
                    <FileCode size={14} color="var(--accent)" />
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{name}</span>
                    <Tooltip title={t('k8s:storage.copyConfigName')}>
                        <Button
                            size="small"
                            type="text"
                            icon={<Copy size={11} />}
                            onClick={async () => {
                                if (await copyText(name)) {
                                    message.success(t('k8s:storage.copiedConfigName'))
                                }
                            }}
                        />
                    </Tooltip>
                </Space>
            ),
        },
        {
            title: t('k8s:storage.colNamespace'),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag color="blue">{ns}</Tag>,
        },
        {
            title: t('k8s:storage.colKeyCount'),
            dataIndex: 'dataCount',
            key: 'dataCount',
            width: 150,
            render: (count: number) => <Tag color="geekblue">{t('k8s:storage.keyCount', { count })}</Tag>,
        },
        {
            title: t('k8s:storage.colKeys'),
            key: 'keys',
            render: (_, record) => {
                const keys = Object.keys(record.data || {})
                return (
                    <Space size={4} wrap>
                        {keys.slice(0, 5).map((k) => (
                            <Tag key={k} color="default" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                                {k}
                            </Tag>
                        ))}
                        {keys.length > 5 && <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>+{keys.length - 5} ...</span>}
                    </Space>
                )
            },
        },
        {
            title: t('k8s:storage.colCreatedAt'),
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 160,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{tVal || '-'}</span>
            ),
        },
        {
            title: t('k8s:storage.colActions'),
            key: 'actions',
            width: 170,
            align: 'right',
            render: (_, record) => (
                <Space size={6}>
                    <Button
                        size="small"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml('ConfigMap', record.namespace, record.name)}
                    >
                        {t('common:edit')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:storage.deleteConfigConfirm', { name: record.name })}
                        description={t('k8s:storage.deleteConfigDesc', { namespace: record.namespace })}
                        okText={t('common:confirm')}
                        cancelText={t('common:cancel')}
                        okButtonProps={{ danger: true }}
                        onConfirm={() => handleDeleteConfigMap(record)}
                    >
                        <Button size="small" danger icon={<Trash2 size={12} />}>
                            {t('common:delete')}
                        </Button>
                    </Popconfirm>
                </Space>
            ),
        },
    ]

    const secretColumns: ColumnsType<K8sSecretInfo> = [
        {
            title: t('k8s:storage.colSecretName'),
            dataIndex: 'name',
            key: 'name',
            render: (name: string, record) => (
                <Space size={8}>
                    <Lock size={14} color="#eab308" />
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{name}</span>
                    <Tooltip title={t('k8s:storage.copySecretName')}>
                        <Button
                            size="small"
                            type="text"
                            icon={<Copy size={11} />}
                            onClick={async () => {
                                if (await copyText(name)) {
                                    message.success(t('k8s:storage.copiedSecretName'))
                                }
                            }}
                        />
                    </Tooltip>
                </Space>
            ),
        },
        {
            title: t('k8s:storage.colNamespace'),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag color="blue">{ns}</Tag>,
        },
        {
            title: t('k8s:storage.colSecretType'),
            dataIndex: 'type',
            key: 'type',
            width: 200,
            render: (type: string) => (
                <span className={s.monoText} style={{ color: 'var(--text-dim)', fontSize: 11.5 }}>
                    {type}
                </span>
            ),
        },
        {
            title: t('k8s:storage.colKeyCount'),
            dataIndex: 'dataCount',
            key: 'dataCount',
            width: 120,
            render: (count: number) => <Tag color="gold">{t('k8s:storage.keyCount', { count })}</Tag>,
        },
        {
            title: t('k8s:storage.colCreatedAt'),
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 160,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{tVal || '-'}</span>
            ),
        },
        {
            title: t('k8s:storage.colActions'),
            key: 'actions',
            width: 170,
            align: 'right',
            render: (_, record) => (
                <Space size={6}>
                    <Button
                        size="small"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml('Secret', record.namespace, record.name)}
                    >
                        {t('common:edit')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:storage.deleteSecretConfirm', { name: record.name })}
                        description={t('k8s:storage.deleteSecretDesc', { namespace: record.namespace })}
                        okText={t('common:confirm')}
                        cancelText={t('common:cancel')}
                        okButtonProps={{ danger: true }}
                        onConfirm={() => handleDeleteSecret(record)}
                    >
                        <Button size="small" danger icon={<Trash2 size={12} />}>
                            {t('common:delete')}
                        </Button>
                    </Popconfirm>
                </Space>
            ),
        },
    ]

    const pvcColumns: ColumnsType<K8sPVCInfo> = [
        {
            title: t('k8s:storage.colPvcName'),
            dataIndex: 'name',
            key: 'name',
            render: (name: string, record) => (
                <Space size={8}>
                    <HardDrive size={14} color="var(--accent)" />
                    <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>{name}</span>
                    <Tooltip title={t('k8s:storage.copyPvcName')}>
                        <Button
                            size="small"
                            type="text"
                            icon={<Copy size={11} />}
                            onClick={async () => {
                                if (await copyText(name)) {
                                    message.success(t('k8s:storage.copiedPvcName'))
                                }
                            }}
                        />
                    </Tooltip>
                </Space>
            ),
        },
        {
            title: t('k8s:storage.colNamespace'),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag color="blue">{ns}</Tag>,
        },
        {
            title: t('k8s:storage.colStatus'),
            dataIndex: 'status',
            key: 'status',
            width: 120,
            render: (st: string) => {
                const isBound = st === 'Bound'
                return (
                    <span className={`${s.statusBadge} ${isBound ? s.statusRunning : s.statusPending}`}>
                        {isBound && <span className={s.pulseDot} />}
                        <span>{st}</span>
                    </span>
                )
            },
        },
        {
            title: t('k8s:storage.colCapacity'),
            dataIndex: 'capacity',
            key: 'capacity',
            width: 130,
            render: (cap: string) => (
                <span className={s.monoText} style={{ fontWeight: 600, color: 'var(--ok)' }}>
                    {cap || '-'}
                </span>
            ),
        },
        {
            title: t('k8s:storage.colVolume'),
            key: 'pv',
            render: (_, record) => (
                <div style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)' }}>
                    <div>PV: {record.volumeName || t('k8s:storage.unbound')}</div>
                    <div style={{ color: 'var(--text-dim)' }}>SC: {record.storageClass || 'default'}</div>
                </div>
            ),
        },
        {
            title: t('k8s:storage.colCreatedAt'),
            dataIndex: 'createdAt',
            key: 'createdAt',
            width: 160,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{tVal || '-'}</span>
            ),
        },
        {
            title: t('k8s:storage.colActions'),
            key: 'actions',
            width: 170,
            align: 'right',
            render: (_, record) => (
                <Space size={6}>
                    <Button
                        size="small"
                        icon={<Code size={12} />}
                        onClick={() => openEditYaml('PersistentVolumeClaim', record.namespace, record.name)}
                    >
                        {t('common:edit')}
                    </Button>
                    <Popconfirm
                        title={t('k8s:storage.deletePvcConfirm', { name: record.name })}
                        description={t('k8s:storage.deletePvcDesc', { namespace: record.namespace })}
                        okText={t('common:confirm')}
                        cancelText={t('common:cancel')}
                        okButtonProps={{ danger: true }}
                        onConfirm={() => handleDeletePVC(record)}
                    >
                        <Button size="small" danger icon={<Trash2 size={12} />}>
                            {t('common:delete')}
                        </Button>
                    </Popconfirm>
                </Space>
            ),
        },
    ]

    const getResourceKindName = () => {
        if (subTab === 'configmap') return 'ConfigMap'
        if (subTab === 'secret') return 'Secret'
        return 'PersistentVolumeClaim'
    }

    return (
        <div>
            {/* 顶部工具栏 */}
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <Segmented
                        size="small"
                        value={subTab}
                        onChange={(v) => {
                            setSubTab(v as any)
                            setPage(1)
                        }}
                        options={[
                            {
                                label: (
                                    <Space size={6}>
                                        <FileCode size={13} />
                                        <span>{t('k8s:storage.cmTab', { count: configMaps.length })}</span>
                                    </Space>
                                ),
                                value: 'configmap',
                            },
                            {
                                label: (
                                    <Space size={6}>
                                        <Lock size={13} />
                                        <span>{t('k8s:storage.secretTab', { count: secrets.length })}</span>
                                    </Space>
                                ),
                                value: 'secret',
                            },
                            {
                                label: (
                                    <Space size={6}>
                                        <HardDrive size={13} />
                                        <span>{t('k8s:storage.pvcTab', { count: pvcs.length })}</span>
                                    </Space>
                                ),
                                value: 'pvc',
                            },
                        ]}
                    />

                    <Input
                        placeholder={t('k8s:storage.searchCommonPlaceholder')}
                        prefix={<Search size={13} color="var(--text-dim)" />}
                        value={searchKw}
                        onChange={(e) => {
                            setSearchKw(e.target.value)
                            setPage(1)
                        }}
                        style={{ width: 280 }}
                        size="small"
                        allowClear
                    />
                </div>

                <div className={s.toolbarRight}>
                    <Button
                        type="primary"
                        icon={<Plus size={13} />}
                        size="small"
                        onClick={() => openCreateYaml(getResourceKindName())}
                    >
                        {`${t('common:create')} ${subTab === 'configmap' ? 'ConfigMap' : subTab === 'secret' ? 'Secret' : 'PVC'}`}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="small"
                        onClick={fetchData}
                    >
                        {t('common:refresh')}
                    </Button>
                </div>
            </div>

            {/* 表格 */}
            {subTab === 'configmap' ? (
                <Table
                    columns={cmColumns}
                    dataSource={filteredConfigMaps}
                    rowKey={(r) => `${r.namespace}/${r.name}`}
                    loading={loading}
                    size="small"
                    pagination={{
                        current: page,
                        pageSize: pageSize,
                        total: filteredConfigMaps.length,
                        showSizeChanger: true,
                        pageSizeOptions: ['10', '20', '50', '100'],
                        showTotal: (total, range) => t('common:paginationTotal', { defaultValue: `第 ${range[0]}-${range[1]} 条 / 共 ${total} 条`, from: range[0], to: range[1], total }),
                        onChange: (p, ps) => {
                            setPage(p)
                            setPageSize(ps)
                        },
                    }}
                />
            ) : subTab === 'secret' ? (
                <Table
                    columns={secretColumns}
                    dataSource={filteredSecrets}
                    rowKey={(r) => `${r.namespace}/${r.name}`}
                    loading={loading}
                    size="small"
                    pagination={{
                        current: page,
                        pageSize: pageSize,
                        total: filteredSecrets.length,
                        showSizeChanger: true,
                        pageSizeOptions: ['10', '20', '50', '100'],
                        showTotal: (total, range) => t('common:paginationTotal', { defaultValue: `第 ${range[0]}-${range[1]} 条 / 共 ${total} 条`, from: range[0], to: range[1], total }),
                        onChange: (p, ps) => {
                            setPage(p)
                            setPageSize(ps)
                        },
                    }}
                />
            ) : (
                <Table
                    columns={pvcColumns}
                    dataSource={filteredPvcs}
                    rowKey={(r) => `${r.namespace}/${r.name}`}
                    loading={loading}
                    size="small"
                    pagination={{
                        current: page,
                        pageSize: pageSize,
                        total: filteredPvcs.length,
                        showSizeChanger: true,
                        pageSizeOptions: ['10', '20', '50', '100'],
                        showTotal: (total, range) => t('common:paginationTotal', { defaultValue: `第 ${range[0]}-${range[1]} 条 / 共 ${total} 条`, from: range[0], to: range[1], total }),
                        onChange: (p, ps) => {
                            setPage(p)
                            setPageSize(ps)
                        },
                    }}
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
                        ? yamlKind === 'ConfigMap'
                            ? DEFAULT_CONFIGMAP_TEMPLATE(currentNamespace)
                            : yamlKind === 'Secret'
                                ? DEFAULT_SECRET_TEMPLATE(currentNamespace)
                                : DEFAULT_PVC_TEMPLATE(currentNamespace)
                        : undefined
                }
                onSuccess={fetchData}
            />
        </div>
    )
}
