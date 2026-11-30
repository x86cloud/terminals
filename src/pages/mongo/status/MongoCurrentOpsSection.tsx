import { Button, Popconfirm, Table, Tag, Tooltip } from 'antd'
import { XOctagon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import s from '../StatusPanel.module.less'

export interface ParsedCurrentOp {
    opid: string | number
    active: boolean
    secs_running?: number
    microsecs_running?: number
    op?: string
    ns?: string
    client?: string
    commandSummary: string
    raw: any
}

interface Props {
    currentOpsList: ParsedCurrentOp[]
    killingOp: string | number | null
    onKillOp: (opid: string | number) => void
}

export default function MongoCurrentOpsSection({ currentOpsList, killingOp, onKillOp }: Props) {
    const { t } = useTranslation(['db', 'common'])

    return (
        <div className={s.sectionBox}>
            <div className={s.sectionHeader}>
                <span>{t('mongo.status.currentOps.title', '活动操作列表（$currentOp）')}</span>
                <span style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
                    {t('mongo.status.currentOps.activeCount', {
                        count: currentOpsList.length,
                        defaultValue: `共 ${currentOpsList.length} 个正在执行的活动操作`,
                    })}
                </span>
            </div>

            <Table
                size="small"
                rowKey="opid"
                dataSource={currentOpsList}
                pagination={false}
                columns={[
                    {
                        title: 'OpID',
                        dataIndex: 'opid',
                        width: 100,
                        render: (v) => <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{v}</span>,
                    },
                    {
                        title: t('mongo.status.currentOps.colNs', '命名空间 (ns)'),
                        dataIndex: 'ns',
                        width: 160,
                        ellipsis: true,
                    },
                    {
                        title: t('mongo.status.currentOps.colType', '操作类型'),
                        dataIndex: 'op',
                        width: 90,
                        render: (op) => <Tag color="cyan">{op}</Tag>,
                    },
                    {
                        title: t('mongo.status.currentOps.colClient', '客户端'),
                        dataIndex: 'client',
                        width: 150,
                        ellipsis: true,
                    },
                    {
                        title: t('mongo.status.currentOps.colDuration', '耗时 (s)'),
                        dataIndex: 'secs_running',
                        width: 85,
                        sorter: (a, b) => (a.secs_running || 0) - (b.secs_running || 0),
                        render: (sec) => (
                            <span style={{ color: sec > 2 ? '#ef4444' : 'inherit', fontWeight: sec > 2 ? 700 : 400 }}>
                                {sec}s
                            </span>
                        ),
                    },
                    {
                        title: t('mongo.status.currentOps.colCommand', '命令详情'),
                        dataIndex: 'commandSummary',
                        ellipsis: true,
                        render: (cmd) => (
                            <Tooltip title={cmd} mouseEnterDelay={0.3}>
                                <span style={{ fontFamily: 'monospace', fontSize: 11 }}>{cmd}</span>
                            </Tooltip>
                        ),
                    },
                    {
                        title: t('mongo.status.currentOps.colAction', '操作'),
                        width: 90,
                        align: 'center',
                        render: (_, record) => (
                            <Popconfirm
                                title={t('mongo.status.currentOps.killConfirm', {
                                    opid: record.opid,
                                    defaultValue: `确定要强行终止该操作 (OpID: ${record.opid}) 吗？`,
                                })}
                                okText={t('mongo.status.currentOps.killOk', '强行终止')}
                                cancelText={t('common:cancel', '取消')}
                                okButtonProps={{ danger: true }}
                                onConfirm={() => onKillOp(record.opid)}
                            >
                                <Button
                                    size="small"
                                    type="text"
                                    danger
                                    icon={<XOctagon size={12} />}
                                    loading={killingOp === record.opid}
                                />
                            </Popconfirm>
                        ),
                    },
                ]}
            />
        </div>
    )
}
