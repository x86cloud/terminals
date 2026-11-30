import { useState } from 'react'
import { Alert, App, Button, InputNumber, Modal, Radio, Select, Space, Table, Tag, Tooltip } from 'antd'
import { Copy, RotateCw, Sliders } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { copyText } from '@/utils'
import s from '../StatusPanel.module.less'

export interface ParsedSlowQuery {
    key: number
    ts: string
    millis: number
    op: string
    ns: string
    keysExamined: string | number
    docsExamined: string | number
    nreturned: string | number
    responseLength?: number
    client: string
    commandSummary: string
    cmdStr: string
    raw: string
}

interface Props {
    databases: string[]
    profilerDb: string
    setProfilerDb: (db: string) => void
    profilerStatus: { was?: number; slowms?: number } | null
    parsedSlowQueries: ParsedSlowQuery[]
    loadingSlow: boolean
    slowError: string
    onRefreshSlow: () => void
    profilerModalOpen: boolean
    setProfilerModalOpen: (open: boolean) => void
    editLevel: number
    setEditLevel: (lvl: number) => void
    editSlowMs: number
    setEditSlowMs: (ms: number) => void
    savingProfiler: boolean
    onSaveProfiler: () => void
}

export default function MongoSlowQueriesSection({
    databases,
    profilerDb,
    setProfilerDb,
    profilerStatus,
    parsedSlowQueries,
    loadingSlow,
    slowError,
    onRefreshSlow,
    profilerModalOpen,
    setProfilerModalOpen,
    editLevel,
    setEditLevel,
    editSlowMs,
    setEditSlowMs,
    savingProfiler,
    onSaveProfiler,
}: Props) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()
    const [cmdDetailModal, setCmdDetailModal] = useState<{ open: boolean; title: string; json: string } | null>(null)

    return (
        <>
            <div className={s.sectionBox}>
                <div className={s.sectionHeader}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span>{t('mongo.status.slowQueries.title', '慢查询分析 (system.profile)')}</span>
                        <Select
                            size="small"
                            style={{ width: 140 }}
                            value={profilerDb}
                            onChange={setProfilerDb}
                            options={[
                                { label: t('mongo.status.slowQueries.adminDb', 'admin 库'), value: 'admin' },
                                ...databases.filter((d) => d !== 'admin').map((d) => ({ label: d, value: d })),
                            ]}
                        />
                        {profilerStatus?.was === 0 && (
                            <Tag color="default">{t('mongo.status.slowQueries.profilerOff', 'Profiler 未开启 (Level 0)')}</Tag>
                        )}
                        {profilerStatus?.was === 1 && (
                            <Tag color="green">
                                {t('mongo.status.slowQueries.profilerSlow', {
                                    slowms: profilerStatus.slowms ?? 100,
                                    defaultValue: `Profiler 仅慢操作 (Level 1, 阈值: ${profilerStatus.slowms ?? 100}ms)`,
                                })}
                            </Tag>
                        )}
                        {profilerStatus?.was === 2 && (
                            <Tag color="warning">{t('mongo.status.slowQueries.profilerAll', 'Profiler 全量操作 (Level 2)')}</Tag>
                        )}
                    </div>

                    <Space size={8}>
                        <Button size="small" icon={<Sliders size={12} />} onClick={() => setProfilerModalOpen(true)}>
                            {t('mongo.status.slowQueries.configBtn', '配置 Profiler')}
                        </Button>
                        <Button
                            size="small"
                            type="text"
                            icon={<RotateCw size={12} className={loadingSlow ? 'spin' : ''} />}
                            onClick={onRefreshSlow}
                        >
                            {t('mongo.status.slowQueries.refresh', '刷新')}
                        </Button>
                    </Space>
                </div>

                {slowError && (
                    <Alert
                        type="info"
                        showIcon
                        message={t('mongo.status.slowQueries.tip', { error: slowError, defaultValue: `提示: ${slowError}` })}
                        description={t(
                            'mongo.status.slowQueries.tipDesc',
                            '若提示集合不存在，说明当前库尚未开启 Profiler 或尚未产生慢查询记录。可点击上方「配置 Profiler」开启记录。'
                        )}
                    />
                )}

                <Table
                    size="small"
                    rowKey="key"
                    loading={loadingSlow}
                    dataSource={parsedSlowQueries}
                    pagination={{ pageSize: 20, size: 'small', showSizeChanger: true }}
                    columns={[
                        {
                            title: t('mongo.status.slowQueries.colExecTime', '执行时间'),
                            dataIndex: 'ts',
                            width: 160,
                            render: (ts) => <span style={{ fontSize: 11 }}>{ts}</span>,
                        },
                        {
                            title: t('mongo.status.slowQueries.colDuration', '耗时'),
                            dataIndex: 'millis',
                            width: 90,
                            sorter: (a, b) => a.millis - b.millis,
                            render: (ms) => {
                                let color = '#22c55e'
                                if (ms >= 1000) color = '#ef4444'
                                else if (ms >= 300) color = '#f97316'
                                else if (ms >= 100) color = '#eab308'
                                return (
                                    <Tag style={{ color, borderColor: color, background: 'transparent', fontWeight: 600 }}>
                                        {ms}ms
                                    </Tag>
                                )
                            },
                        },
                        {
                            title: t('mongo.status.slowQueries.colType', '类型'),
                            dataIndex: 'op',
                            width: 85,
                            render: (op) => {
                                const map: Record<string, string> = {
                                    query: 'blue',
                                    insert: 'green',
                                    update: 'orange',
                                    remove: 'red',
                                    command: 'cyan',
                                }
                                return <Tag color={map[op] || 'default'}>{op}</Tag>
                            },
                        },
                        {
                            title: t('mongo.status.slowQueries.colNs', '命名空间 (ns)'),
                            dataIndex: 'ns',
                            width: 160,
                            ellipsis: true,
                            render: (ns) => <span style={{ fontFamily: 'monospace', fontSize: 11.5 }}>{ns}</span>,
                        },
                        {
                            title: t('mongo.status.slowQueries.colRatio', '扫描 / 返回比'),
                            width: 170,
                            render: (_, r) => (
                                <span style={{ fontSize: 11, fontFamily: 'monospace' }}>
                                    {t('mongo.status.slowQueries.colRatioVal', {
                                        docs: r.docsExamined,
                                        keys: r.keysExamined,
                                        nreturned: r.nreturned,
                                        defaultValue: `扫描 ${r.docsExamined} / 索引 ${r.keysExamined} / 返回 ${r.nreturned}`,
                                    })}
                                </span>
                            ),
                        },
                        {
                            title: t('mongo.status.slowQueries.colClient', '客户端'),
                            dataIndex: 'client',
                            width: 130,
                            ellipsis: true,
                            render: (cl) => <span style={{ fontSize: 11 }}>{cl}</span>,
                        },
                        {
                            title: t('mongo.status.slowQueries.colSummary', '命令摘要'),
                            dataIndex: 'commandSummary',
                            ellipsis: true,
                            render: (cmd, r) => (
                                <span
                                    style={{ fontFamily: 'monospace', fontSize: 11, cursor: 'pointer', color: 'var(--accent)' }}
                                    onClick={() =>
                                        setCmdDetailModal({
                                            open: true,
                                            title: t('mongo.status.slowQueries.detailTitle', {
                                                ns: r.ns,
                                                millis: r.millis,
                                                defaultValue: `慢查询详情 (${r.ns} - ${r.millis}ms)`,
                                            }),
                                            json: r.cmdStr || r.raw,
                                        })
                                    }
                                >
                                    {cmd}
                                </span>
                            ),
                        },
                        {
                            title: t('mongo.status.slowQueries.colAction', '操作'),
                            width: 80,
                            align: 'center',
                            render: (_, r) => (
                                <Tooltip title={t('mongo.status.slowQueries.copyCmd', '复制命令 JSON')}>
                                    <Button
                                        size="small"
                                        type="text"
                                        icon={<Copy size={12} />}
                                        onClick={async () => {
                                            if (await copyText(r.cmdStr || r.raw)) {
                                                message.success(t('mongo.status.slowQueries.copiedCmd', '已复制慢查询命令'))
                                            }
                                        }}
                                    />
                                </Tooltip>
                            ),
                        },
                    ]}
                />
            </div>

            <Modal
                title={cmdDetailModal?.title || t('mongo.status.slowQueries.defaultDetailTitle', '慢查询详情')}
                open={Boolean(cmdDetailModal?.open)}
                onCancel={() => setCmdDetailModal(null)}
                footer={[
                    <Button
                        key="copy"
                        icon={<Copy size={12} />}
                        onClick={async () => {
                            if (cmdDetailModal && (await copyText(cmdDetailModal.json))) {
                                message.success(t('mongo.status.slowQueries.copiedFullCmd', '已复制完整命令'))
                            }
                        }}
                    >
                        {t('mongo.status.slowQueries.copyJson', '复制 JSON')}
                    </Button>,
                    <Button key="close" type="primary" onClick={() => setCmdDetailModal(null)}>
                        {t('mongo.status.slowQueries.close', '关闭')}
                    </Button>,
                ]}
                width={650}
            >
                <div style={{ maxHeight: 420, overflow: 'auto', background: 'var(--bg-2, #181a1f)', padding: 12, borderRadius: 6, margin: '10px 0' }}>
                    <pre style={{ margin: 0, fontSize: 12, fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                        {cmdDetailModal?.json}
                    </pre>
                </div>
            </Modal>

            <Modal
                title={t('mongo.status.slowQueries.configModalTitle', {
                    db: profilerDb,
                    defaultValue: `配置数据库 [${profilerDb}] Profiler`,
                })}
                open={profilerModalOpen}
                onCancel={() => !savingProfiler && setProfilerModalOpen(false)}
                onOk={onSaveProfiler}
                confirmLoading={savingProfiler}
                okText={t('mongo.status.slowQueries.saveConfig', '保存配置')}
                cancelText={t('common:cancel', '取消')}
                width={480}
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '10px 0' }}>
                    <div>
                        <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 8 }}>
                            {t('mongo.status.slowQueries.levelLabel', '分析日志级别 (Profiling Level)：')}
                        </div>
                        <Radio.Group
                            value={editLevel}
                            onChange={(e) => setEditLevel(e.target.value)}
                            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
                        >
                            <Radio value={0}>
                                <div>
                                    <span style={{ fontWeight: 600 }}>{t('mongo.status.slowQueries.level0Title', 'Level 0 - 关闭')}</span>
                                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{t('mongo.status.slowQueries.level0Desc', '不收集任何查询日志，零性能损耗')}</div>
                                </div>
                            </Radio>
                            <Radio value={1}>
                                <div>
                                    <span style={{ fontWeight: 600 }}>{t('mongo.status.slowQueries.level1Title', 'Level 1 - 仅慢查询 (推荐)')}</span>
                                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{t('mongo.status.slowQueries.level1Desc', '仅记录耗时超过阈值的操作到 system.profile')}</div>
                                </div>
                            </Radio>
                            <Radio value={2}>
                                <div>
                                    <span style={{ fontWeight: 600 }}>{t('mongo.status.slowQueries.level2Title', 'Level 2 - 全量收集 (调试)')}</span>
                                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{t('mongo.status.slowQueries.level2Desc', '记录库内所有读写操作，会产生一定 I/O 写入开销')}</div>
                                </div>
                            </Radio>
                        </Radio.Group>
                    </div>

                    {editLevel > 0 && (
                        <div>
                            <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 6 }}>
                                {t('mongo.status.slowQueries.slowmsLabel', '慢查询耗时阈值 (slowms)：')}
                            </div>
                            <Space size={8}>
                                <InputNumber
                                    min={1}
                                    max={60000}
                                    value={editSlowMs}
                                    onChange={(v) => setEditSlowMs(v || 100)}
                                    addonAfter="ms"
                                    style={{ width: 140 }}
                                />
                                <span style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                                    {t('mongo.status.slowQueries.slowmsDefault', '默认 100ms')}
                                </span>
                            </Space>
                        </div>
                    )}

                    <Alert
                        type="info"
                        showIcon
                        message={t(
                            'mongo.status.slowQueries.cappedTip',
                            '提示：MongoDB 的 system.profile 是一个固定集合 (Capped Collection)，不会无限增长，重启或手动调用即可重置。'
                        )}
                    />
                </div>
            </Modal>
        </>
    )
}
