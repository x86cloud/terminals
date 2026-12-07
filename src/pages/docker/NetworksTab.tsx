import { useState, useEffect } from 'react'
import {
    DataTable,
    type DataTableColumn,
    Button,
    Input,
    Stack,
    Tag,
    Modal,
    Tooltip,
    toast,
    Popconfirm,
    Popover,
    Select,
} from '@/components/ui'
import { Plus, Trash2, RefreshCw, Search } from 'lucide-react'
import { API } from '@/api'
import type { DockerNetworkInfo } from '@/types'
import { useTranslation } from 'react-i18next'
import s from './DockerClient.module.less'

interface Props {
    serverId: string
    refreshSignal?: number
    onMutate?: () => void
}

export default function NetworksTab({ serverId, refreshSignal = 0, onMutate }: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const [networks, setNetworks] = useState<DockerNetworkInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [busyMap, setBusyMap] = useState<Record<string, boolean>>({})
    const [searchKw, setSearchKw] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)

    // 创建网络模态框
    const [createModal, setCreateModal] = useState(false)
    const [netName, setNetName] = useState('')
    const [netDriver, setNetDriver] = useState('bridge')
    const [creating, setCreating] = useState(false)

    const fetchNetworks = async () => {
        setLoading(true)
        try {
            const list = await API.dockerListNetworks(serverId)
            setNetworks(list)
        } catch (err: any) {
            toast.error(t('networks.fetchFail', { defaultValue: '获取网络列表失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        fetchNetworks()
    }, [serverId])

    useEffect(() => {
        if (refreshSignal > 0) {
            fetchNetworks()
        }
    }, [refreshSignal])

    const handleCreate = async () => {
        if (!netName.trim()) {
            toast.warning(t('networks.reqName', '请输入网络名称'))
            return
        }
        setCreating(true)
        try {
            await API.dockerCreateNetwork(serverId, netName.trim(), netDriver.trim() || 'bridge')
            toast.success(t('networks.createSuccess', { defaultValue: '网络 [{{name}}] 已创建', name: netName.trim() }))
            setCreateModal(false)
            setNetName('')
            fetchNetworks()
            onMutate?.()
        } catch (err: any) {
            toast.error(t('networks.createFail', { defaultValue: '创建网络失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setCreating(false)
        }
    }

    const handleDelete = async (id: string, name: string) => {
        if (busyMap[id]) return
        setBusyMap((prev) => ({ ...prev, [id]: true }))
        const hide = toast.loading(t('networks.deleting', { defaultValue: '正在删除网络 [{{name}}]...', name }), 0)
        try {
            await API.dockerRemoveNetwork(serverId, id)
            toast.success(t('networks.deleteSuccess', { defaultValue: '已删除网络 [{{name}}]', name }))
            fetchNetworks()
            onMutate?.()
        } catch (err: any) {
            toast.error(t('networks.deleteFail', { defaultValue: '删除网络失败: {{error}}', error: err.message || String(err) }))
        } finally {
            hide()
            setBusyMap((prev) => {
                const next = { ...prev }
                delete next[id]
                return next
            })
        }
    }

    const filtered = networks.filter((n) => {
        if (searchKw.trim()) {
            const kw = searchKw.toLowerCase()
            const matchName = n.name.toLowerCase().includes(kw)
            const matchDriver = n.driver.toLowerCase().includes(kw)
            const matchSubnet = (n.subnet || '').toLowerCase().includes(kw)
            if (!matchName && !matchDriver && !matchSubnet) return false
        }
        return true
    })

    const columns: DataTableColumn<DockerNetworkInfo>[] = [
        {
            title: t('networks.colName', '网络名称 (Network Name)'),
            dataIndex: 'name',
            render: (name: string, record) => (
                <div>
                    <div style={{ fontWeight: 600, color: 'var(--text)' }} className={s.monoText}>
                        {name}
                    </div>
                    <div className={s.monoText} style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                        ID: {record.shortId}
                    </div>
                </div>
            ),
        },
        {
            title: t('networks.colDriver', '驱动类型 (Driver)'),
            dataIndex: 'driver',
            width: 130,
            render: (driver: string) => {
                const tone =
                    driver === 'bridge'
                        ? 'blue'
                        : driver === 'host'
                            ? 'purple'
                            : driver === 'null'
                                ? 'default'
                                : 'cyan'
                return <Tag tone={tone}>{driver}</Tag>
            },
        },
        {
            title: t('networks.colScope', '作用域 (Scope)'),
            dataIndex: 'scope',
            width: 100,
            render: (scope: string) => <Tag>{scope || 'local'}</Tag>,
        },
        {
            title: t('networks.colSubnet', '子网网段 (Subnet)'),
            dataIndex: 'subnet',
            width: 180,
            render: (subnet: string) => (
                <span className={s.monoText} style={{ fontSize: 12 }}>
                    {subnet || '-'}
                </span>
            ),
        },
        {
            title: t('networks.colGateway', '网关地址 (Gateway)'),
            dataIndex: 'gateway',
            width: 160,
            render: (gateway: string) => (
                <span className={s.monoText} style={{ fontSize: 12 }}>
                    {gateway || '-'}
                </span>
            ),
        },
        {
            title: t('networks.colConnected', '已连接容器'),
            dataIndex: 'containers',
            width: 130,
            render: (cMap: Record<string, string>) => {
                const count = cMap ? Object.keys(cMap).length : 0
                if (count === 0) return <span style={{ color: 'var(--text-faint)' }}>{t('networks.zeroConnected', '0 个')}</span>
                const content = (
                    <div style={{ maxHeight: 200, overflow: 'auto' }}>
                        {Object.entries(cMap).map(([id, nameAndIp]) => (
                            <div key={id} style={{ fontSize: 12, padding: '2px 0' }} className={s.monoText}>
                                {nameAndIp}
                            </div>
                        ))}
                    </div>
                )
                return (
                    <Popover content={content} title={t('networks.connectedTitle', '已连接容器列表')}>
                        <Tag tone="info" style={{ cursor: 'pointer' }}>
                            {t('networks.connectedCount', { count, defaultValue: `${count} 个容器` })}
                        </Tag>
                    </Popover>
                )
            },
        },
        {
            title: t('networks.colActions', '操作'),
            key: 'actions',
            width: 90,
            render: (_, record) => {
                const isDefault = ['bridge', 'host', 'none'].includes(record.name)
                if (isDefault) {
                    return <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>{t('networks.systemPreset', '系统预置')}</span>
                }
                const isBusy = !!busyMap[record.id]
                return (
                    <Popconfirm
                        title={t('networks.confirmDelete', '确定要删除此网络吗？')}
                        description={t('networks.deleteDesc', '如果仍有容器连接在该网络上，删除将会失败')}
                        onConfirm={() => handleDelete(record.id, record.name)}
                        confirmText={t('networks.deleteBtn', '删除')}
                        cancelText={t('networks.cancelBtn', '取消')}
                        danger
                        disabled={isBusy}
                    >
                        <Tooltip content={t('networks.deleteTooltip', '删除自定义网络')}>
                            <Button size="sm" variant="danger-ghost" loading={isBusy} disabled={isBusy} icon={<Trash2 size={13} />} />
                        </Tooltip>
                    </Popconfirm>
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
                        placeholder={t('networks.searchPlaceholder', '搜索网络名称 / 驱动 / 网段...')}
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
                        icon={<Plus size={14} />}
                        size="sm"
                        onClick={() => setCreateModal(true)}
                    >
                        {t('networks.newNetwork', '新建网络')}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={fetchNetworks}
                    >
                        {t('common:refresh', '刷新')}
                    </Button>
                </div>
            </div>

            {/* 网络表格 */}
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

            {/* 创建网络模态框 */}
            <Modal
                title={t('networks.createTitle', '创建 Docker 自定义网络')}
                open={createModal}
                onOpenChange={(v) => {
                    if (!v && !creating) setCreateModal(false)
                }}
                footer={[
                    <Button key="cancel" onClick={() => setCreateModal(false)} disabled={creating}>
                        {t('networks.cancelBtn', '取消')}
                    </Button>,
                    <Button key="create" variant="primary" loading={creating} onClick={handleCreate}>
                        {t('networks.createBtn', '创建')}
                    </Button>,
                ]}
                width={480}
                centered
            >
                <Stack gap={12} style={{ width: '100%', padding: '8px 0' }}>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>
                            {t('networks.netNameLabel', '网络名称 (Network Name)')} <span style={{ color: 'var(--danger)' }}>*</span>
                        </div>
                        <Input
                            placeholder={t('networks.netNamePlaceholder', '如: app_net / custom_bridge')}
                            value={netName}
                            onChange={(e) => setNetName(e.target.value)}
                            onPressEnter={handleCreate}
                        />
                    </div>
                    <div>
                        <div style={{ fontSize: 13, marginBottom: 4, fontWeight: 500 }}>{t('networks.driverLabel', '驱动类型 (Driver)')}</div>
                        <Select
                            style={{ width: '100%' }}
                            value={netDriver}
                            onValueChange={(val) => setNetDriver(val)}
                            options={[
                                { label: t('networks.driverBridge', 'bridge (默认桥接网络)'), value: 'bridge' },
                                { label: t('networks.driverOverlay', 'overlay (多主机/集群网络)'), value: 'overlay' },
                                { label: t('networks.driverMacvlan', 'macvlan (直通物理网卡)'), value: 'macvlan' },
                                { label: t('networks.driverIpvlan', 'ipvlan (轻量 IP 虚拟化)'), value: 'ipvlan' },
                            ]}
                        />
                    </div>
                </Stack>
            </Modal>
        </div>
    )
}
