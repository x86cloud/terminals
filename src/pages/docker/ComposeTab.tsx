import { useState } from 'react'
import {
    Play,
    Square,
    RotateCw,
    FileText,
    Search,
    Plus,
    Trash2,
    RefreshCw,
    Copy,
    Layers,
    Edit3,
    Check,
    MoreHorizontal,
} from 'lucide-react'
import {
    DataTable,
    type DataTableColumn,
    Button,
    Dropdown,
    type DropdownItem,
    Input,
    Inline,
    Tag,
    Drawer,
    Modal,
    Switch,
    RadioGroup,
    Select,
    Tooltip,
} from '@/components/ui'
import { useTranslation } from 'react-i18next'
import type { DockerComposeServiceInfo } from '@/types'
import ContainerTerminalModal, { ContainerExecTarget } from '@/components/common/ContainerTerminalModal'
import ContainerLogsDrawer from './components/ContainerLogsDrawer'
import ComposeServiceSubTable from './compose/ComposeServiceSubTable'
import ComposeEditorDrawer from './compose/ComposeEditorDrawer'
import { useComposeStacks } from './compose/useComposeStacks'
import type { MergedComposeItem } from './compose/composeEnvUtils'
import s from './DockerClient.module.less'

interface Props {
    serverId: string
    isActive?: boolean
    refreshSignal?: number
    onMutate?: () => void
}

export default function ComposeTab({ serverId, isActive = true, refreshSignal = 0, onMutate }: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const {
        items,
        filtered,
        loading,
        autoRefreshMs,
        setAutoRefreshMs,
        busyProjects,
        busyContainers,
        filterState,
        setFilterState,
        searchKw,
        setSearchKw,
        page,
        setPage,
        pageSize,
        setPageSize,
        copiedId,
        copyUUID,
        fetchData,
        handleDelete,
        handleControl,
        handleContainerControl,
        stackLogDrawer,
        fetchStackLogs,
        closeStackLogs,
    } = useComposeStacks({ serverId, isActive, refreshSignal, onMutate })

    const [editorOpen, setEditorOpen] = useState(false)
    const [editingItem, setEditingItem] = useState<MergedComposeItem | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<MergedComposeItem | null>(null)
    const [deleteWithVolumes, setDeleteWithVolumes] = useState(false)
    const [containerLogDrawer, setContainerLogDrawer] = useState<{
        open: boolean
        containerId: string
        containerName: string
    }>({ open: false, containerId: '', containerName: '' })
    const [execTarget, setExecTarget] = useState<ContainerExecTarget | null>(null)

    const openCreateDrawer = () => {
        setEditingItem(null)
        setEditorOpen(true)
    }

    const openEditDrawer = (item: MergedComposeItem) => {
        setEditingItem(item)
        setEditorOpen(true)
    }

    const openContainerLogs = (svc: DockerComposeServiceInfo) => {
        setContainerLogDrawer({
            open: true,
            containerId: svc.containerId,
            containerName: svc.containerName || svc.serviceName,
        })
    }

    const columns: DataTableColumn<MergedComposeItem>[] = [
        {
            title: t('compose.colProject', { defaultValue: 'Compose 项目' }),
            key: 'name',
            width: 280,
            render: (_, record) => (
                <Inline gap={10} align="flex-start">
                    <div
                        style={{
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            background: record.isLocal ? 'var(--accent-soft)' : 'rgba(147, 51, 234, 0.12)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: record.isLocal ? 'var(--accent)' : '#9333ea',
                            marginTop: 2,
                            flexShrink: 0,
                        }}
                    >
                        <Layers size={18} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text)' }}>
                                {record.name}
                            </span>
                            {record.isLocal ? (
                                <Tag tone="blue" style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 6px' }}>
                                    {t('compose.tagLocal', { defaultValue: '本地受管' })}
                                </Tag>
                            ) : (
                                <Tag tone="purple" style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 6px' }}>
                                    {t('compose.tagExternal', { defaultValue: '外部容器' })}
                                </Tag>
                            )}
                        </div>
                        {record.id ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span
                                    style={{
                                        fontSize: 11,
                                        fontFamily: 'var(--font-mono)',
                                        color: 'var(--text-dim)',
                                    }}
                                    title={record.id}
                                >
                                    UUID: {record.id.slice(0, 8)}...{record.id.slice(-4)}
                                </span>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    style={{ padding: '0 2px', height: 16 }}
                                    icon={copiedId === record.id ? <Check size={11} color="var(--ok)" /> : <Copy size={11} />}
                                    onClick={() => void copyUUID(record.id)}
                                />
                            </div>
                        ) : (
                            <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                                {t('compose.noLocalUuid', { defaultValue: '暂未生成本地 UUID' })}
                            </span>
                        )}
                    </div>
                </Inline>
            ),
        },
        {
            title: t('compose.colRunStatus', { defaultValue: '运行状态' }),
            dataIndex: 'status',
            key: 'status',
            width: 140,
            render: (status: string) => {
                let badgeClass = s.statusStopped
                let label = t('compose.statusStopped', { defaultValue: '已停止' })
                if (status === 'running') {
                    badgeClass = s.statusRunning
                    label = t('compose.statusRunning', { defaultValue: '全部运行中' })
                } else if (status === 'partially_running') {
                    badgeClass = s.statusPaused
                    label = t('compose.statusPartiallyRunning', { defaultValue: '部分运行' })
                } else if (status === 'not_deployed') {
                    return (
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                            <Tag style={{ margin: 0 }}>{t('compose.statusNotDeployed', { defaultValue: '未部署' })}</Tag>
                        </span>
                    )
                }
                return (
                    <span className={`${s.statusBadge} ${badgeClass}`}>
                        {status === 'running' && <span className={s.pulseDot} />}
                        <span>{label}</span>
                    </span>
                )
            },
        },
        {
            title: t('compose.colServicesAndContainers', { defaultValue: '服务与容器' }),
            key: 'services',
            width: 170,
            render: (_, record) => {
                if (record.status === 'not_deployed') {
                    return <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>-</span>
                }
                const isAll = record.runningServices === record.totalServices && record.totalServices > 0
                return (
                    <Tag tone={isAll ? 'success' : record.runningServices > 0 ? 'warning' : 'default'}>
                        {t('compose.servicesRunning', {
                            defaultValue: '{{running}} / {{total}} 服务运行中',
                            running: record.runningServices,
                            total: record.totalServices,
                        })}
                    </Tag>
                )
            },
        },
        {
            title: t('compose.colConfigAndTime', { defaultValue: '配置与更新时间' }),
            key: 'time',
            render: (_, record) => (
                <div>
                    <div style={{ fontSize: 12, color: 'var(--text)' }}>
                        {record.updatedAt || record.createdAt || '-'}
                    </div>
                    <div
                        style={{
                            fontSize: 11,
                            color: 'var(--text-dim)',
                            fontFamily: 'var(--font-mono)',
                            marginTop: 2,
                        }}
                        title={record.configFiles}
                    >
                        {record.configFiles}
                    </div>
                </div>
            ),
        },
        {
            title: t('compose.colActions', { defaultValue: '操作' }),
            key: 'actions',
            width: 165,
            render: (_, record) => {
                const projBusy = busyProjects[record.name]
                const isDeployed = record.status !== 'not_deployed'
                const isRunning = record.status === 'running'

                const moreItems: DropdownItem[] = [
                    ...(isDeployed
                        ? [
                              ...(!isRunning
                                  ? [
                                        {
                                            key: 'stop',
                                            label: t('compose.stopAllTooltip', { defaultValue: '停止全部服务' }),
                                            icon: <Square size={13} color="var(--warn)" />,
                                            disabled: !!projBusy,
                                            onClick: () => void handleControl(record.name, 'stop'),
                                        },
                                    ]
                                  : [
                                        {
                                            key: 'start',
                                            label: t('compose.startAllTooltip', { defaultValue: '启动全部服务' }),
                                            icon: <Play size={13} color="var(--ok)" />,
                                            disabled: !!projBusy,
                                            onClick: () => void handleControl(record.name, 'start'),
                                        },
                                    ]),
                              {
                                  key: 'restart',
                                  label: t('compose.restartAllTooltip', { defaultValue: '重启所有服务' }),
                                  icon: <RotateCw size={13} color="var(--accent)" />,
                                  disabled: !!projBusy,
                                  onClick: () => void handleControl(record.name, 'restart'),
                              },
                              { key: 'divider-danger', divider: true },
                          ]
                        : []),
                    {
                        key: 'delete',
                        label: t('compose.deleteTooltip', { defaultValue: '停止并移除项目 (Down & Clean)' }),
                        icon: <Trash2 size={13} />,
                        danger: true,
                        disabled: !!projBusy,
                        onClick: () => {
                            setDeleteWithVolumes(false)
                            setDeleteTarget(record)
                        },
                    },
                ]

                return (
                    <Inline gap={4}>
                        <Tooltip
                            content={
                                record.isLocal
                                    ? t('compose.editTooltip', { defaultValue: '编辑 YAML 配置并更新' })
                                    : t('compose.claimTooltip', { defaultValue: '认领/导入为本地受管 Compose' })
                            }
                        >
                            <Button
                                size="sm"
                                variant={record.isLocal ? 'ghost' : 'link'}
                                icon={<Edit3 size={13} color={record.isLocal ? 'var(--accent)' : undefined} />}
                                onClick={() => openEditDrawer(record)}
                            >
                                {!record.isLocal ? t('compose.claimManage', { defaultValue: '认领受管' }) : undefined}
                            </Button>
                        </Tooltip>

                        {isDeployed && (
                            <>
                                {isRunning ? (
                                    <Tooltip content={t('compose.stopAllTooltip', { defaultValue: '停止全部服务' })}>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            loading={projBusy === 'stop'}
                                            disabled={!!projBusy && projBusy !== 'stop'}
                                            icon={<Square size={13} color="var(--warn)" />}
                                            onClick={() => void handleControl(record.name, 'stop')}
                                        />
                                    </Tooltip>
                                ) : (
                                    <Tooltip content={t('compose.startAllTooltip', { defaultValue: '启动全部服务' })}>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            loading={projBusy === 'start'}
                                            disabled={!!projBusy && projBusy !== 'start'}
                                            icon={<Play size={13} color="var(--ok)" />}
                                            onClick={() => void handleControl(record.name, 'start')}
                                        />
                                    </Tooltip>
                                )}

                                <Tooltip content={t('compose.stackLogsTooltip', { defaultValue: '查看项目聚合日志' })}>
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        icon={<FileText size={13} />}
                                        onClick={() => void fetchStackLogs(record.name, 200)}
                                    />
                                </Tooltip>
                            </>
                        )}

                        <Dropdown items={moreItems} placement="bottom-end">
                            <Button
                                size="sm"
                                variant="ghost"
                                loading={projBusy === 'restart' || projBusy === 'delete' || (isRunning ? projBusy === 'start' : projBusy === 'stop')}
                                icon={<MoreHorizontal size={13} />}
                                aria-label={t('compose.moreActions', { defaultValue: '更多操作' })}
                            />
                        </Dropdown>
                    </Inline>
                )
            },
        },
    ]

    return (
        <div>
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <RadioGroup
                        value={filterState}
                        onValueChange={(val) => {
                            setFilterState(val)
                            setPage(1)
                        }}
                        variant="button"
                        size="sm"
                        options={[
                            {
                                label: t('compose.filterAll', { defaultValue: '全部 ({{count}})', count: items.length }),
                                value: 'all',
                            },
                            {
                                label: t('compose.filterRunning', { defaultValue: '运行中 ({{count}})', count: items.filter((st) => st.status === 'running').length }),
                                value: 'running',
                            },
                            {
                                label: t('compose.filterStopped', { defaultValue: '已停止 ({{count}})', count: items.filter((st) => st.status === 'stopped').length }),
                                value: 'stopped',
                            },
                            {
                                label: t('compose.filterNotDeployed', { defaultValue: '未部署 ({{count}})', count: items.filter((st) => st.status === 'not_deployed').length }),
                                value: 'not_deployed',
                            },
                        ]}
                    />

                    <Input
                        placeholder={t('compose.searchPlaceholder', { defaultValue: '搜索项目名称 / UUID / 服务 / 镜像...' })}
                        prefix={<Search size={13} color="var(--text-dim)" />}
                        value={searchKw}
                        onChange={(e) => { setSearchKw(e.target.value); setPage(1) }}
                        style={{ width: 280 }}
                        size="sm"
                        allowClear
                    />
                </div>

                <div className={s.toolbarRight}>
                    <Select
                        size="sm"
                        value={autoRefreshMs}
                        onValueChange={setAutoRefreshMs}
                        style={{ width: 122 }}
                        options={[
                            { label: t('containers.autoRefreshOff', { defaultValue: '自动刷新: 关' }), value: 0 },
                            { label: t('containers.autoRefresh5s', { defaultValue: '自动刷新: 5s' }), value: 5000 },
                            { label: t('containers.autoRefresh10s', { defaultValue: '自动刷新: 10s' }), value: 10000 },
                        ]}
                    />
                    <Button variant="primary" icon={<Plus size={14} />} size="sm" onClick={openCreateDrawer}>
                        {t('compose.newBtn', { defaultValue: '新建' })}
                    </Button>
                    <Button
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="sm"
                        onClick={() => void fetchData(false)}
                    >
                        {t('common:refresh', { defaultValue: '刷新' })}
                    </Button>
                </div>
            </div>

            <DataTable
                columns={columns}
                dataSource={filtered}
                rowKey={(r) => r.id || r.name}
                loading={loading}
                size="sm"
                expandable={{
                    expandedRowRender: (record) => (
                        <ComposeServiceSubTable
                            serverId={serverId}
                            services={record.services || []}
                            busyContainers={busyContainers}
                            onContainerControl={(cid, act) => void handleContainerControl(cid, act)}
                            onOpenLogs={openContainerLogs}
                            onOpenExec={setExecTarget}
                        />
                    ),
                    rowExpandable: (record) => (record.services?.length ?? 0) > 0,
                }}
                pagination={{
                    current: page,
                    pageSize,
                    total: filtered.length,
                    showSizeChanger: true,
                    pageSizeOptions: ['10', '20', '50', '100'],
                    showTotal: (total) => {
                        const from = total === 0 ? 0 : (page - 1) * pageSize + 1
                        const to = Math.min(page * pageSize, total)
                        return t('common:paginationTotal', { defaultValue: `第 ${from}-${to} 条 / 共 ${total} 条`, from, to, total })
                    },
                    onChange: (p, ps) => { setPage(p); setPageSize(ps) },
                }}
            />

            <ComposeEditorDrawer
                open={editorOpen}
                serverId={serverId}
                editingItem={editingItem}
                copiedId={copiedId}
                onCopyUuid={(val) => void copyUUID(val)}
                onClose={() => setEditorOpen(false)}
                onSaved={() => {
                    void fetchData()
                    onMutate?.()
                }}
            />

            <Drawer
                title={t('compose.stackLogsTitle', {
                    defaultValue: '项目聚合日志: {{name}}',
                    name: stackLogDrawer.projectName,
                })}
                open={stackLogDrawer.open}
                onOpenChange={(v) => {
                    if (!v) closeStackLogs()
                }}
                size={760}
                headerExtra={
                    <Inline gap={8}>
                        <Select
                            size="sm"
                            value={stackLogDrawer.tail}
                            style={{ width: 110 }}
                            onValueChange={(val) => void fetchStackLogs(stackLogDrawer.projectName, val)}
                            options={[
                                { label: '100 lines', value: 100 },
                                { label: '200 lines', value: 200 },
                                { label: '500 lines', value: 500 },
                                { label: '1000 lines', value: 1000 },
                            ]}
                        />
                        <Button
                            size="sm"
                            icon={<RefreshCw size={12} className={stackLogDrawer.loading ? 'animate-spin' : ''} />}
                            onClick={() => void fetchStackLogs(stackLogDrawer.projectName, stackLogDrawer.tail)}
                        >
                            {t('common:refresh', { defaultValue: '刷新' })}
                        </Button>
                    </Inline>
                }
            >
                <pre className={s.logTerminal} style={{ height: '100%', minHeight: 420 }}>
                    {stackLogDrawer.error
                        ? `[Error] ${stackLogDrawer.error}`
                        : stackLogDrawer.content || t('containers.noLogs', { defaultValue: '(暂无日志输出)' })}
                </pre>
            </Drawer>

            <ContainerLogsDrawer
                open={containerLogDrawer.open}
                serverId={serverId}
                containerId={containerLogDrawer.containerId}
                containerName={containerLogDrawer.containerName}
                onClose={() =>
                    setContainerLogDrawer({ open: false, containerId: '', containerName: '' })
                }
            />

            <ContainerTerminalModal
                open={!!execTarget}
                onClose={() => setExecTarget(null)}
                target={execTarget}
            />

            <Modal
                title={t('compose.deleteConfirm', { defaultValue: '确定清理删除此项目？' })}
                open={!!deleteTarget}
                onOpenChange={(v) => {
                    if (!v) setDeleteTarget(null)
                }}
                width={460}
                centered
                footer={
                    <Inline gap={8} justify="end">
                        <Button onClick={() => setDeleteTarget(null)}>
                            {t('common:cancel', { defaultValue: '取消' })}
                        </Button>
                        <Button
                            variant="danger"
                            onClick={() => {
                                const target = deleteTarget
                                const withVols = deleteWithVolumes
                                setDeleteTarget(null)
                                if (target) {
                                    void handleDelete(target, withVols)
                                }
                            }}
                        >
                            {t('common:confirm', { defaultValue: '确认' })}
                        </Button>
                    </Inline>
                }
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 6 }}>
                    <div style={{ fontSize: 13, color: 'var(--text)' }}>
                        {deleteTarget?.isLocal
                            ? t('compose.deleteLocalDesc', {
                                  defaultValue: '将停止并删除项目 [{{name}}] 关联的远程容器与网络，并移除本地记录。',
                                  name: deleteTarget?.name || '',
                              })
                            : t('compose.deleteExternalDesc', {
                                  defaultValue: '将停止并移除外部项目 [{{name}}] 关联的远程容器与网络。',
                                  name: deleteTarget?.name || '',
                              })}
                    </div>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            padding: '8px 12px',
                            borderRadius: 6,
                            background: 'var(--bg-2)',
                            border: '1px solid var(--border)',
                        }}
                    >
                        <Switch checked={deleteWithVolumes} onCheckedChange={setDeleteWithVolumes} size="sm" />
                        <span style={{ fontSize: 12, color: deleteWithVolumes ? 'var(--danger)' : 'var(--text-dim)' }}>
                            {t('compose.deleteVolumesOption', {
                                defaultValue: '同时删除项目关联的 Docker 数据卷 (不可恢复)',
                            })}
                        </span>
                    </div>
                </div>
            </Modal>
        </div>
    )
}
