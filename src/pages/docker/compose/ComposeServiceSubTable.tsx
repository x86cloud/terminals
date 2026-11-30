import { Play, Square, RotateCw, FileText, Terminal } from 'lucide-react'
import { Table as AntTable, Button as AntButton, Space as AntSpace, Tag as AntTag, Tooltip as AntTooltip } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useTranslation } from 'react-i18next'
import type { DockerComposeServiceInfo } from '@/types'
import type { ContainerExecTarget } from '@/components/common/ContainerTerminalModal'
import s from '../DockerClient.module.less'

interface Props {
    serverId: string
    services: DockerComposeServiceInfo[]
    busyContainers: Record<string, string>
    onContainerControl: (containerId: string, action: string) => void
    onOpenLogs: (svc: DockerComposeServiceInfo) => void
    onOpenExec: (target: ContainerExecTarget) => void
}

export default function ComposeServiceSubTable({
    serverId,
    services,
    busyContainers,
    onContainerControl,
    onOpenLogs,
    onOpenExec,
}: Props) {
    const { t } = useTranslation(['docker', 'common'])

    const serviceSubColumns: ColumnsType<DockerComposeServiceInfo> = [
        {
            title: t('compose.colService', { defaultValue: '服务名' }),
            dataIndex: 'serviceName',
            width: 140,
            render: (name: string) => (
                <span style={{ fontWeight: 600, color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                    {name}
                </span>
            ),
        },
        {
            title: t('compose.colContainerName', { defaultValue: '容器名称' }),
            dataIndex: 'containerName',
            width: 180,
            render: (name: string, record) => (
                <span className={s.monoText} style={{ fontSize: 11.5 }}>
                    {name} <span style={{ color: 'var(--text-faint)' }}>({record.shortId})</span>
                </span>
            ),
        },
        {
            title: t('compose.colImage', { defaultValue: '镜像' }),
            dataIndex: 'image',
            render: (img: string) => (
                <span className={s.monoText} style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                    {img}
                </span>
            ),
        },
        {
            title: t('compose.colPorts', { defaultValue: '端口映射' }),
            dataIndex: 'ports',
            render: (ports: string) => (
                <span className={s.monoText} style={{ fontSize: 11.5, color: 'var(--text)' }}>
                    {ports || '-'}
                </span>
            ),
        },
        {
            title: t('compose.colStatus', { defaultValue: '状态' }),
            dataIndex: 'state',
            width: 100,
            render: (state: string) => {
                const isRunning = state === 'running'
                return (
                    <AntTag color={isRunning ? 'success' : 'default'} style={{ margin: 0 }}>
                        {state}
                    </AntTag>
                )
            },
        },
        {
            title: t('compose.colActions', { defaultValue: '操作' }),
            key: 'actions',
            width: 160,
            render: (_, record) => {
                const isRunning = record.state === 'running'
                const svcBusy = busyContainers[record.containerId]
                return (
                    <AntSpace size={4}>
                        {isRunning ? (
                            <>
                                <AntTooltip title={t('containers.stopTooltip', { defaultValue: '停止容器' })}>
                                    <AntButton
                                        size="small"
                                        type="text"
                                        loading={svcBusy === 'stop'}
                                        disabled={!!svcBusy && svcBusy !== 'stop'}
                                        icon={<Square size={13} color="var(--warn)" />}
                                        onClick={() => onContainerControl(record.containerId, 'stop')}
                                    />
                                </AntTooltip>
                                <AntTooltip title={t('containers.restartTooltip', { defaultValue: '重启容器' })}>
                                    <AntButton
                                        size="small"
                                        type="text"
                                        loading={svcBusy === 'restart'}
                                        disabled={!!svcBusy && svcBusy !== 'restart'}
                                        icon={<RotateCw size={13} color="var(--accent)" />}
                                        onClick={() => onContainerControl(record.containerId, 'restart')}
                                    />
                                </AntTooltip>
                            </>
                        ) : (
                            <AntTooltip title={t('containers.startTooltip', { defaultValue: '启动容器' })}>
                                <AntButton
                                    size="small"
                                    type="text"
                                    loading={svcBusy === 'start'}
                                    disabled={!!svcBusy && svcBusy !== 'start'}
                                    icon={<Play size={13} color="var(--ok)" />}
                                    onClick={() => onContainerControl(record.containerId, 'start')}
                                />
                            </AntTooltip>
                        )}
                        <AntTooltip title={t('containers.logsTooltip', { defaultValue: '查看实时日志' })}>
                            <AntButton
                                size="small"
                                type="text"
                                icon={<FileText size={13} />}
                                onClick={() => onOpenLogs(record)}
                            />
                        </AntTooltip>
                        <AntTooltip title={t('containers.execTooltip', { defaultValue: '终端 (Exec)' })}>
                            <AntButton
                                size="small"
                                type="text"
                                disabled={!isRunning}
                                icon={<Terminal size={13} />}
                                onClick={() =>
                                    onOpenExec({
                                        type: 'docker',
                                        serverId,
                                        containerId: record.containerId,
                                        title: `${record.serviceName} (${record.containerName || record.shortId})`,
                                        image: record.image,
                                    })
                                }
                            />
                        </AntTooltip>
                    </AntSpace>
                )
            },
        },
    ]

    return (
        <div style={{ margin: '8px 0', padding: '10px 14px', background: 'var(--bg-2)', borderRadius: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: 'var(--text-dim)' }}>
                {t('compose.serviceListTitle', {
                    defaultValue: '项目内服务列表 ({{count}} 个服务)',
                    count: services.length,
                })}
            </div>
            <AntTable
                columns={serviceSubColumns}
                dataSource={services}
                rowKey="containerId"
                pagination={false}
                size="small"
            />
        </div>
    )
}
