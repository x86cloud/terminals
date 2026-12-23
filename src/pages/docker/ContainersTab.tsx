import { useEffect, useState } from 'react'
import { DataTable, type DataTableColumn, Button, Inline, Tag, Tooltip, Dropdown, Modal, type DropdownItem } from '@/components/ui'
import { Play, Square, RotateCw, Pause, FileText, Trash2, Code, Terminal, Loader2, MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DockerContainerInfo } from '@/types'
import ContainerTerminalModal, { ContainerExecTarget } from '@/components/common/ContainerTerminalModal'
import ContainerLogsDrawer from './components/ContainerLogsDrawer'
import InspectModal from './components/InspectModal'
import ContainersToolbar from './containers/ContainersToolbar'
import CreateContainerModal from './containers/CreateContainerModal'
import { useContainers } from './containers/useContainers'
import s from './DockerClient.module.less'

interface Props {
    serverId: string
    isActive?: boolean
    refreshSignal?: number
    onMutate?: () => void
    pendingRunImage?: { image: string; nonce: number } | null
    onConsumePendingRunImage?: () => void
}

export default function ContainersTab({
    serverId,
    isActive = true,
    refreshSignal = 0,
    onMutate,
    pendingRunImage,
    onConsumePendingRunImage,
}: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const {
        containers,
        filtered,
        loading,
        busyMap,
        selectedRowKeys,
        setSelectedRowKeys,
        batchBusy,
        autoRefreshMs,
        setAutoRefreshMs,
        filterState,
        setFilterState,
        searchKw,
        setSearchKw,
        page,
        setPage,
        pageSize,
        setPageSize,
        inspectModal,
        setInspectModal,
        fetchContainers,
        actionPendingLabel,
        handleControl,
        handleBatchAction,
        openInspect,
    } = useContainers({ serverId, isActive, refreshSignal, onMutate })

    const [execTarget, setExecTarget] = useState<ContainerExecTarget | null>(null)
    const [deleteTarget, setDeleteTarget] = useState<DockerContainerInfo | null>(null)
    const [logDrawer, setLogDrawer] = useState<{ open: boolean; container: DockerContainerInfo | null }>({
        open: false,
        container: null,
    })
    const [createModal, setCreateModal] = useState(false)
    const [createInitialImage, setCreateInitialImage] = useState('')

    useEffect(() => {
        if (pendingRunImage?.image) {
            setCreateInitialImage(pendingRunImage.image)
            setCreateModal(true)
            onConsumePendingRunImage?.()
        }
    }, [pendingRunImage?.nonce, pendingRunImage?.image, onConsumePendingRunImage])

    const columns: DataTableColumn<DockerContainerInfo>[] = [
        {
            title: t('containers.colState', { defaultValue: '状态' }),
            dataIndex: 'state',
            width: 135,
            render: (state: string, record) => {
                const busyAction = busyMap[record.id]
                if (busyAction && busyAction !== 'inspect') {
                    return (
                        <div className={`${s.statusBadge} ${s.statusPending}`} title={record.status}>
                            <Loader2 size={12} className="animate-spin" />
                            <span>{actionPendingLabel(busyAction)}</span>
                        </div>
                    )
                }
                const isRunning = state === 'running'
                const isPaused = state === 'paused'
                const isExited = state === 'exited' || state === 'dead'
                return (
                    <div
                        className={`${s.statusBadge} ${isRunning
                            ? s.statusRunning
                            : isPaused
                                ? s.statusPaused
                                : isExited
                                    ? s.statusDead
                                    : s.statusStopped
                            }`}
                        title={record.status}
                    >
                        {isRunning && <span className={s.pulseDot} />}
                        <span style={{ textTransform: 'capitalize' }}>{state}</span>
                    </div>
                )
            },
        },
        {
            title: t('containers.colName', { defaultValue: '容器名称' }),
            dataIndex: 'name',
            width: 180,
            render: (name: string, record) => (
                <div>
                    <div style={{ fontWeight: 600, color: 'var(--text)' }}>{name}</div>
                    <div className={s.monoText} style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                        {record.shortId}
                    </div>
                </div>
            ),
        },
        {
            title: t('containers.colImage', { defaultValue: '镜像' }),
            dataIndex: 'image',
            ellipsis: true,
            render: (img: string) => (
                <span className={s.monoText} title={img}>
                    <Tag tone="cyan">{img}</Tag>
                </span>
            ),
        },
        {
            title: t('containers.colPorts', { defaultValue: '端口映射 (Ports)' }),
            dataIndex: 'portStr',
            width: 200,
            render: (portStr: string) =>
                portStr ? (
                    <span className={s.monoText} style={{ fontSize: 11.5 }}>
                        {portStr}
                    </span>
                ) : (
                    <span style={{ color: 'var(--text-faint)' }}>-</span>
                ),
        },
        {
            title: t('containers.colIp', { defaultValue: '容器 IP' }),
            dataIndex: 'ipAddress',
            width: 120,
            render: (ip: string) => (
                <span className={s.monoText} style={{ color: ip ? 'var(--text)' : 'var(--text-faint)' }}>
                    {ip || '-'}
                </span>
            ),
        },
        {
            title: t('containers.colStatus', { defaultValue: '运行状态 / 创建时间' }),
            dataIndex: 'status',
            width: 160,
            render: (status: string) => (
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{status}</span>
            ),
        },
        {
            title: t('containers.colActions', { defaultValue: '快捷操作' }),
            key: 'actions',
            width: 155,
            render: (_, record) => {
                const isRunning = record.state === 'running'
                const isPaused = record.state === 'paused'
                const busyAction = busyMap[record.id]
                const isLifecycleBusy = !!busyAction && busyAction !== 'inspect'
                const isInspecting = busyAction === 'inspect'

                const moreItems: DropdownItem[] = [
                    ...(isRunning
                        ? [
                              {
                                  key: 'restart',
                                  label: t('containers.restartTooltip', { defaultValue: '重启容器' }),
                                  icon: <RotateCw size={13} />,
                                  disabled: isLifecycleBusy,
                                  onClick: () => void handleControl(record, 'restart'),
                              },
                              {
                                  key: 'pause',
                                  label: t('containers.pauseTooltip', { defaultValue: '暂停容器' }),
                                  icon: <Pause size={13} />,
                                  disabled: isLifecycleBusy,
                                  onClick: () => void handleControl(record, 'pause'),
                              },
                          ]
                        : []),
                    {
                        key: 'inspect',
                        label: t('containers.inspectTooltip', { defaultValue: 'JSON 详情 (Inspect)' }),
                        icon: <Code size={13} />,
                        disabled: isInspecting,
                        onClick: () => void openInspect(record),
                    },
                    { key: 'divider-danger', divider: true },
                    {
                        key: 'delete',
                        label: t('containers.deleteTooltip', { defaultValue: '删除容器' }),
                        icon: <Trash2 size={13} />,
                        danger: true,
                        disabled: isLifecycleBusy,
                        onClick: () => setDeleteTarget(record),
                    },
                ]

                return (
                    <Inline gap={4}>
                        {isRunning ? (
                            <Tooltip content={t('containers.stopTooltip', { defaultValue: '停止容器' })}>
                                <Button
                                    size="sm"
                                    variant="danger-ghost"
                                    loading={busyAction === 'stop'}
                                    disabled={isLifecycleBusy && busyAction !== 'stop'}
                                    icon={<Square size={13} />}
                                    onClick={() => void handleControl(record, 'stop')}
                                />
                            </Tooltip>
                        ) : isPaused ? (
                            <Tooltip content={t('containers.resumeTooltip', { defaultValue: '恢复运行' })}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    style={{ color: 'var(--ok)' }}
                                    loading={busyAction === 'unpause'}
                                    disabled={isLifecycleBusy && busyAction !== 'unpause'}
                                    icon={<Play size={13} />}
                                    onClick={() => void handleControl(record, 'unpause')}
                                />
                            </Tooltip>
                        ) : (
                            <Tooltip content={t('containers.startTooltip', { defaultValue: '启动容器' })}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    style={{ color: 'var(--ok)' }}
                                    loading={busyAction === 'start'}
                                    disabled={isLifecycleBusy && busyAction !== 'start'}
                                    icon={<Play size={13} />}
                                    onClick={() => void handleControl(record, 'start')}
                                />
                            </Tooltip>
                        )}

                        <Tooltip content={t('containers.logsTooltip', { defaultValue: '实时日志' })}>
                            <Button
                                size="sm"
                                variant="ghost"
                                icon={<FileText size={13} />}
                                onClick={() => setLogDrawer({ open: true, container: record })}
                            />
                        </Tooltip>

                        <Tooltip content={t('containers.execTooltip', { defaultValue: '终端 (Exec)' })}>
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={!isRunning || isLifecycleBusy}
                                icon={<Terminal size={13} />}
                                onClick={() =>
                                    setExecTarget({
                                        type: 'docker',
                                        serverId,
                                        containerId: record.id,
                                        title: record.name || record.shortId || record.id.slice(0, 12),
                                        image: record.image,
                                    })
                                }
                            />
                        </Tooltip>

                        <Dropdown items={moreItems} placement="bottom-end">
                            <Button
                                size="sm"
                                variant="ghost"
                                loading={
                                    busyAction === 'restart' ||
                                    busyAction === 'pause' ||
                                    busyAction === 'remove' ||
                                    busyAction === 'forceremove' ||
                                    isInspecting
                                }
                                icon={<MoreHorizontal size={13} />}
                                aria-label={t('containers.moreActions', { defaultValue: '更多操作' })}
                            />
                        </Dropdown>
                    </Inline>
                )
            },
        },
    ]

    return (
        <div>
            <ContainersToolbar
                containers={containers}
                filterState={filterState}
                onFilterStateChange={(v) => {
                    setFilterState(v)
                    setPage(1)
                }}
                searchKw={searchKw}
                onSearchKwChange={(v) => {
                    setSearchKw(v)
                    setPage(1)
                }}
                autoRefreshMs={autoRefreshMs}
                onAutoRefreshChange={setAutoRefreshMs}
                loading={loading}
                onOpenCreate={() => {
                    setCreateInitialImage('')
                    setCreateModal(true)
                }}
                onRefresh={() => void fetchContainers(false)}
                selectedCount={selectedRowKeys.length}
                batchBusy={batchBusy}
                onBatchAction={(act) => void handleBatchAction(act)}
                onClearSelection={() => setSelectedRowKeys([])}
            />

            <DataTable
                columns={columns}
                dataSource={filtered}
                rowKey="id"
                loading={loading}
                size="sm"
                rowSelection={{ selectedRowKeys, onChange: setSelectedRowKeys }}
                pagination={{
                    current: page,
                    pageSize,
                    total: filtered.length,
                    showSizeChanger: true,
                    pageSizeOptions: ['10', '20', '50', '100'],
                    showTotal: (total) => {
                        const from = total === 0 ? 0 : (page - 1) * pageSize + 1
                        const to = Math.min(page * pageSize, total)
                        return t('common:paginationTotal', {
                            defaultValue: `第 ${from}-${to} 条 / 共 ${total} 条`,
                            from,
                            to,
                            total,
                        })
                    },
                    onChange: (p, ps) => {
                        setPage(p)
                        setPageSize(ps)
                    },
                }}
                scroll={{ x: 1050 }}
            />

            <ContainerLogsDrawer
                open={logDrawer.open}
                serverId={serverId}
                containerId={logDrawer.container?.id || ''}
                containerName={logDrawer.container?.name || logDrawer.container?.shortId || ''}
                onClose={() => setLogDrawer({ open: false, container: null })}
            />

            <InspectModal
                open={inspectModal.open}
                title={inspectModal.title}
                json={inspectModal.json}
                kind="container"
                onClose={() => setInspectModal({ open: false, title: '', json: '' })}
            />

            <CreateContainerModal
                open={createModal}
                serverId={serverId}
                initialImage={createInitialImage}
                onClose={() => setCreateModal(false)}
                onCreated={async () => {
                    await fetchContainers(true)
                    onMutate?.()
                }}
            />

            <ContainerTerminalModal
                open={!!execTarget}
                onClose={() => setExecTarget(null)}
                target={execTarget}
            />

            <Modal
                open={!!deleteTarget}
                title={t('containers.deleteConfirm', { defaultValue: '确定要删除此容器吗？' })}
                width={420}
                onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}
                footer={
                    <Inline gap={8} style={{ justifyContent: 'flex-end' }}>
                        <Button onClick={() => setDeleteTarget(null)}>
                            {t('containers.cancelBtn', { defaultValue: '取消' })}
                        </Button>
                        <Button
                            variant="danger"
                            onClick={() => {
                                if (!deleteTarget) return
                                const target = deleteTarget
                                setDeleteTarget(null)
                                void handleControl(target, target.state === 'running' ? 'forceremove' : 'remove')
                            }}
                        >
                            {t('containers.deleteBtn', { defaultValue: '删除' })}
                        </Button>
                    </Inline>
                }
            >
                <div style={{ fontSize: 13, color: 'var(--text-dim)', lineHeight: 1.6 }}>
                    <div style={{ color: 'var(--text)', fontWeight: 500, marginBottom: 4 }}>
                        {deleteTarget?.name || deleteTarget?.shortId}
                    </div>
                    {deleteTarget?.state === 'running'
                        ? t('containers.deleteRunningDesc', { defaultValue: '该容器当前正在运行，将执行强制删除 (-f)' })
                        : t('containers.deleteDesc', { defaultValue: '此操作不可逆' })}
                </div>
            </Modal>
        </div>
    )
}
