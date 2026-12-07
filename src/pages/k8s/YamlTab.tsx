import { useState } from 'react'
import {
    DataTable,
    Inline,
    Tag,
    Button,
    Input,
    Modal,
    Segmented,
    Tooltip,
    Dropdown,
    toast,
    Empty,
    type DataTableColumn,
    type DropdownItem,
} from '@/components/ui'
import {
    Play,
    Square,
    Edit3,
    Trash2,
    Plus,
    RefreshCw,
    Copy,
    RotateCcw,
    Sliders,
    Box,
    Network,
    FileCode,
    Layers,
    MoreHorizontal,
    Search,
    ExternalLink,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { copyText } from '@/utils'
import type { K8sOrchestrationRecord } from '@/types'
import { useK8sOrchestrations } from './yaml/useK8sOrchestrations'
import K8sOrchestrationDrawer from './yaml/K8sOrchestrationDrawer'
import K8sOfflineModal from './yaml/K8sOfflineModal'
import s from './K8sClient.module.less'

interface Props {
    serverId: string
    currentNamespace: string
    active?: boolean
    refreshSignal?: number
    onNavigateToResource?: (kind: string, name: string, namespace?: string) => void
}

export default function YamlTab({
    serverId,
    currentNamespace,
    active = true,
    refreshSignal = 0,
    onNavigateToResource,
}: Props) {
    const { t } = useTranslation(['k8s', 'common'])

    const {
        records,
        filteredRecords,
        loading,
        searchKw,
        setSearchKw,
        statusFilter,
        setStatusFilter,
        page,
        setPage,
        pageSize,
        setPageSize,
        deployingId,
        fetchRecords,
        handleRowDeploy,
        handleDeleteRecordOnly,
    } = useK8sOrchestrations({ serverId, active, refreshSignal })

    const [drawerOpen, setDrawerOpen] = useState(false)
    const [editingRecord, setEditingRecord] = useState<K8sOrchestrationRecord | null>(null)
    const [offlineTarget, setOfflineTarget] = useState<K8sOrchestrationRecord | null>(null)
    const [deleteLocalTarget, setDeleteLocalTarget] = useState<K8sOrchestrationRecord | null>(null)

    const renderKindIcon = (kind: string) => {
        const k = (kind || '').toLowerCase()
        if (['deployment', 'statefulset', 'daemonset', 'replicaset'].includes(k)) {
            return <Sliders size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
        }
        if (k === 'pod') {
            return <Box size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
        }
        if (['service', 'ingress', 'endpoints'].includes(k)) {
            return <Network size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
        }
        if (['configmap', 'secret', 'persistentvolumeclaim', 'pvc'].includes(k)) {
            return <FileCode size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
        }
        return <Layers size={12} style={{ marginRight: 4, verticalAlign: -1 }} />
    }

    const columns: DataTableColumn<K8sOrchestrationRecord>[] = [
        {
            title: t('k8s:yaml.colName'),
            dataIndex: 'name',
            key: 'name',
            width: 200,
            render: (name: string, record) => (
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, color: 'var(--text)' }}>{name}</span>
                        <Tooltip content={t('common:copy')}>
                            <Button
                                variant="ghost"
                                size="sm"
                                icon={<Copy size={11} />}
                                style={{ padding: 0, width: 16, height: 16, color: 'var(--text-faint)' }}
                                onClick={async (e) => {
                                    e.stopPropagation()
                                    if (await copyText(name)) {
                                        toast.success(t('k8s:yaml.copiedRecordName'))
                                    }
                                }}
                            />
                        </Tooltip>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-faint)', marginTop: 2, fontFamily: 'monospace' }}>
                        ID: {record.id.slice(0, 8)}...
                    </div>
                </div>
            ),
        },
        {
            title: t('k8s:yaml.colDefaultNamespace'),
            dataIndex: 'namespace',
            key: 'namespace',
            width: 140,
            render: (ns: string) => <Tag tone="blue">{ns || 'default'}</Tag>,
        },
        {
            title: t('k8s:yaml.colClusterStatus'),
            dataIndex: 'status',
            key: 'status',
            width: 130,
            render: (status: string) => {
                const isDeployed = status === 'deployed'
                return isDeployed ? (
                    <Tag tone="success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span className={s.onlineDot} style={{ width: 5, height: 5 }} />
                        <span>{t('k8s:yaml.statusDeployed')}</span>
                    </Tag>
                ) : (
                    <Tag tone="default" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--text-faint)' }} />
                        <span>{t('k8s:yaml.statusOffline')}</span>
                    </Tag>
                )
            },
        },
        {
            title: t('k8s:yaml.colResourcesNav'),
            key: 'resources',
            render: (_, record) => {
                const resList = record.resources || []
                if (resList.length === 0) {
                    return (
                        <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                            {record.resourcesSummary || '-'}
                        </span>
                    )
                }
                return (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        {resList.map((res, idx) => (
                            <Tooltip
                                key={`${res.kind}-${res.name}-${idx}`}
                                content={t('k8s:yaml.resTooltip', {
                                    kind: res.kind,
                                    name: res.name,
                                    namespace: res.namespace || record.namespace,
                                })}
                            >
                                <Tag
                                    style={{
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        padding: '2px 8px',
                                        borderRadius: 4,
                                        background: 'var(--bg-2)',
                                        borderColor: 'var(--border)',
                                        color: 'var(--text)',
                                        fontSize: 12,
                                        margin: 0,
                                        transition: 'all 0.2s',
                                    }}
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        onNavigateToResource?.(
                                            res.kind,
                                            res.name,
                                            res.namespace || record.namespace
                                        )
                                    }}
                                >
                                    {renderKindIcon(res.kind)}
                                    <span style={{ fontWeight: 600, color: 'var(--accent)', marginRight: 4 }}>
                                        {res.kind}
                                    </span>
                                    <span style={{ fontFamily: 'monospace' }}>{res.name}</span>
                                    <ExternalLink size={10} style={{ marginLeft: 4, opacity: 0.6 }} />
                                </Tag>
                            </Tooltip>
                        ))}
                    </div>
                )
            },
        },
        {
            title: t('k8s:yaml.colLastUpdated'),
            dataIndex: 'updatedAt',
            key: 'updatedAt',
            width: 170,
            render: (tVal: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                    {tVal ? new Date(tVal).toLocaleString() : '-'}
                </span>
            ),
        },
        {
            title: t('common:action'),
            key: 'action',
            width: 190,
            render: (_, record) => {
                const isDeploying = deployingId === record.id
                const isDeployed = record.status === 'deployed'

                const moreMenuItems: DropdownItem[] = [
                    ...(isDeployed
                        ? [
                              {
                                  key: 'redeploy',
                                  label: t('k8s:yaml.redeploy'),
                                  icon: <RotateCcw size={13} />,
                                  disabled: isDeploying,
                                  onClick: () => void handleRowDeploy(record),
                              },
                          ]
                        : []),
                    {
                        key: 'copy_yaml',
                        label: t('k8s:yaml.copyYamlContent'),
                        icon: <Copy size={13} />,
                        onClick: async () => {
                            if (await copyText(record.yamlContent)) {
                                toast.success(t('k8s:yaml.copiedYaml'))
                            }
                        },
                    },
                    { key: 'div', divider: true },
                    {
                        key: 'delete_local_only',
                        danger: true,
                        label: t('k8s:yaml.deleteLocalOnly'),
                        icon: <Trash2 size={13} />,
                        onClick: () => setDeleteLocalTarget(record),
                    },
                ]

                return (
                    <Inline gap={6}>
                        {isDeployed ? (
                            <Tooltip content={t('k8s:yaml.offlineTooltip')}>
                                <Button
                                    size="sm"
                                    variant="danger-ghost"
                                    icon={<Square size={12} />}
                                    onClick={() => setOfflineTarget(record)}
                                >
                                    {t('k8s:yaml.offlineBtn')}
                                </Button>
                            </Tooltip>
                        ) : (
                            <Tooltip content={t('k8s:yaml.deployTooltip')}>
                                <Button
                                    variant="primary"
                                    size="sm"
                                    icon={<Play size={12} />}
                                    loading={isDeploying}
                                    style={{
                                        background: 'var(--ok, #52c41a)',
                                        borderColor: 'var(--ok, #52c41a)',
                                    }}
                                    onClick={() => void handleRowDeploy(record)}
                                >
                                    {t('k8s:yaml.deployBtn')}
                                </Button>
                            </Tooltip>
                        )}

                        <Tooltip content={t('k8s:yaml.editTooltip')}>
                            <Button
                                size="sm"
                                icon={<Edit3 size={12} />}
                                onClick={() => {
                                    setEditingRecord(record)
                                    setDrawerOpen(true)
                                }}
                            >
                                {t('common:edit')}
                            </Button>
                        </Tooltip>

                        <Dropdown items={moreMenuItems} trigger="click">
                            <Button size="sm" icon={<MoreHorizontal size={13} />} />
                        </Dropdown>
                    </Inline>
                )
            },
        },
    ]

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 14 }}>
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <Button
                        variant="primary"
                        icon={<Plus size={13} />}
                        onClick={() => {
                            setEditingRecord(null)
                            setDrawerOpen(true)
                        }}
                    >
                        {t('k8s:yaml.newBtn')}
                    </Button>

                    <Input
                        prefix={<Search size={14} color="var(--text-dim)" />}
                        placeholder={t('k8s:yaml.searchBarPlaceholder')}
                        value={searchKw}
                        onChange={(e) => setSearchKw(e.target.value)}
                        allowClear
                        style={{ width: 280 }}
                    />

                    <Segmented
                        value={statusFilter}
                        onValueChange={(val) => {
                            setStatusFilter(val)
                            setPage(1)
                        }}
                        options={[
                            {
                                value: 'all',
                                label: t('k8s:yaml.filterAll', { count: records.length }),
                            },
                            {
                                value: 'deployed',
                                label: t('k8s:yaml.filterDeployed', {
                                    count: records.filter((r) => r.status === 'deployed').length,
                                }),
                            },
                            {
                                value: 'not_deployed',
                                label: t('k8s:yaml.filterOffline', {
                                    count: records.filter((r) => r.status !== 'deployed').length,
                                }),
                            },
                        ]}
                    />
                </div>

                <div className={s.toolbarRight}>
                    <Tooltip content={t('k8s:yaml.refreshTooltip')}>
                        <Button
                            icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                            onClick={() => void fetchRecords()}
                        />
                    </Tooltip>
                </div>
            </div>

            <div style={{ flex: 1, minHeight: 0 }}>
                <DataTable<K8sOrchestrationRecord>
                    columns={columns}
                    dataSource={filteredRecords}
                    rowKey="id"
                    loading={loading}
                    size="md"
                    pagination={{
                        current: page,
                        pageSize,
                        total: filteredRecords.length,
                        onChange: (p, ps) => {
                            setPage(p)
                            setPageSize(ps)
                        },
                        showSizeChanger: true,
                        showTotal: (total) => t('k8s:yaml.totalRecords', { total }),
                    }}
                    emptyText={
                        <Empty
                            description={
                                <div style={{ color: 'var(--text-dim)', marginBottom: 8 }}>
                                    {t('k8s:yaml.emptyText')}
                                </div>
                            }
                        />
                    }
                />
            </div>

            <Modal
                open={!!deleteLocalTarget}
                onOpenChange={(v) => { if (!v) setDeleteLocalTarget(null) }}
                title={t('k8s:yaml.deleteLocalConfirmTitle')}
                footer={
                    <>
                        <Button onClick={() => setDeleteLocalTarget(null)}>{t('common:cancel')}</Button>
                        <Button
                            variant="danger"
                            onClick={async () => {
                                if (!deleteLocalTarget) return
                                const rec = deleteLocalTarget
                                setDeleteLocalTarget(null)
                                await handleDeleteRecordOnly(rec)
                            }}
                        >
                            {t('k8s:yaml.deleteLocalConfirmOk')}
                        </Button>
                    </>
                }
            >
                <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>
                    {t('k8s:yaml.deleteLocalConfirmDesc')}
                </div>
            </Modal>

            <K8sOrchestrationDrawer
                open={drawerOpen}
                serverId={serverId}
                currentNamespace={currentNamespace}
                editingRecord={editingRecord}
                onClose={() => setDrawerOpen(false)}
                onApplied={fetchRecords}
            />

            <K8sOfflineModal
                open={!!offlineTarget}
                serverId={serverId}
                record={offlineTarget}
                onClose={() => setOfflineTarget(null)}
                onOfflined={fetchRecords}
            />
        </div>
    )
}
