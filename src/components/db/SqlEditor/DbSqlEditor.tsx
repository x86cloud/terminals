import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Tooltip, Segmented, Inline, DataTable, toast } from '@/components/ui'
import {
    Play,
    Plus,
    Clock,
    Zap,
    Download,
    FileCode,
    AlertCircle,
    Sparkles,
} from 'lucide-react'
import CodeEditor from '@/components/CodeEditor'
import TabBar, { TabItem } from '@/components/common/TabBar'
import { copyText } from '@/utils'
import { DbSqlEditorAdapter, DbQueryResult, ExplainPlanResult } from '../types'
import s from './DbSqlEditor.module.less'

interface QueryTab {
    id: string
    title: string
    sql: string
    result: DbQueryResult | null
    durationMs?: number
    error?: string
    explainResult?: ExplainPlanResult | null
    resultMode: 'table' | 'explain' | 'json'
}

export interface DbSqlEditorProps {
    adapter: DbSqlEditorAdapter
    initialSql?: string
}

function PlanTreeNodes({ nodes, depth = 0 }: { nodes: any[]; depth?: number }) {
    if (!nodes || nodes.length === 0) return null
    return (
        <div style={{ paddingLeft: depth > 0 ? 18 : 0, borderLeft: depth > 0 ? '1px dashed var(--border)' : undefined, marginLeft: depth > 0 ? 8 : 0 }}>
            {nodes.map((node, i) => (
                <div key={node.key || i} style={{ marginTop: 4 }}>
                    <div>{node.title}</div>
                    {node.children && node.children.length > 0 && (
                        <PlanTreeNodes nodes={node.children} depth={depth + 1} />
                    )}
                </div>
            ))}
        </div>
    )
}

export default function DbSqlEditor({ adapter, initialSql }: DbSqlEditorProps) {
    const { t } = useTranslation(['db', 'common'])
    const { dialect, placeholder, defaultSql } = adapter

    const [tabs, setTabs] = useState<QueryTab[]>([
        {
            id: 'tab_1',
            title: t('db:sql.queryTitle', { index: 1, defaultValue: '查询 1' }),
            sql: initialSql || defaultSql,
            result: null,
            explainResult: null,
            resultMode: 'table',
        },
    ])
    const [activeTabId, setActiveTabId] = useState('tab_1')
    const [running, setRunning] = useState(false)

    const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0]

    const updateActiveTab = (patch: Partial<QueryTab>) => {
        setTabs((prev) => prev.map((t) => (t.id === activeTabId ? { ...t, ...patch } : t)))
    }

    const tabItems: TabItem[] = useMemo(() => {
        return tabs.map((t) => ({
            key: t.id,
            label: t.title,
            icon: <Play size={12} />,
            closable: tabs.length > 1,
        }))
    }, [tabs])

    const handleAddTab = () => {
        const id = 'tab_' + Date.now()
        const newTab: QueryTab = {
            id,
            title: t('db:sql.queryTitle', { index: tabs.length + 1, defaultValue: `查询 ${tabs.length + 1}` }),
            sql: '',
            result: null,
            explainResult: null,
            resultMode: 'table',
        }
        setTabs((prev) => [...prev, newTab])
        setActiveTabId(id)
    }

    const handleCloseTab = (id: string) => {
        if (tabs.length <= 1) return
        const nextTabs = tabs.filter((t) => t.id !== id)
        setTabs(nextTabs)
        if (activeTabId === id && nextTabs.length > 0) {
            const closedIdx = tabs.findIndex((t) => t.id === id)
            const nextActive = nextTabs[Math.min(closedIdx, nextTabs.length - 1)]
            if (nextActive) setActiveTabId(nextActive.id)
        }
    }

    const handleCloseAllTabs = () => {
        if (tabs.length <= 1) return
        const first = tabs[0]
        setTabs([first])
        setActiveTabId(first.id)
    }

    const handleCloseLeftTabs = (targetId: string) => {
        const idx = tabs.findIndex((t) => t.id === targetId)
        if (idx <= 0) return
        const nextTabs = tabs.slice(idx)
        setTabs(nextTabs)
        setActiveTabId(targetId)
    }

    const handleCloseRightTabs = (targetId: string) => {
        const idx = tabs.findIndex((t) => t.id === targetId)
        if (idx < 0 || idx >= tabs.length - 1) return
        const nextTabs = tabs.slice(0, idx + 1)
        setTabs(nextTabs)
        setActiveTabId(targetId)
    }

    // 执行 SQL
    const handleRunSql = async () => {
        const sqlText = activeTab.sql.trim()
        if (!sqlText) {
            toast.warning(t('db:sql.inputSqlPlaceholder'))
            return
        }

        setRunning(true)
        const t0 = performance.now()
        try {
            const res = await adapter.runSql(sqlText)
            const durationMs = res.durationMs ?? Math.round(performance.now() - t0)
            updateActiveTab({
                result: res,
                durationMs,
                error: res.error || '',
                resultMode: 'table',
            })
            if (res.error) {
                toast.error(t('db:sql.execError', { error: res.error }))
            }
        } catch (e: any) {
            const durationMs = Math.round(performance.now() - t0)
            const errStr = e.message || String(e)
            updateActiveTab({
                result: { columns: [], rows: [], affected: 0, rowCount: 0 },
                durationMs,
                error: errStr,
                resultMode: 'table',
            })
            toast.error(t('db:sql.execFail', { error: errStr }))
        } finally {
            setRunning(false)
        }
    }

    // 执行 EXPLAIN 分析
    const handleExplain = async () => {
        const sqlText = activeTab.sql.trim()
        if (!sqlText) {
            toast.warning(t('db:sql.inputExplainPlaceholder'))
            return
        }

        if (!adapter.explainSql) {
            toast.info(t('db:sql.noExplainSupport'))
            return
        }

        setRunning(true)
        try {
            const planRes = await adapter.explainSql(sqlText)
            updateActiveTab({
                explainResult: planRes,
                resultMode: 'explain',
            })
        } catch (e: any) {
            toast.error(t('db:sql.explainFail', { error: e.message || e }))
        } finally {
            setRunning(false)
        }
    }

    // 导出 CSV
    const handleExportCsv = () => {
        if (!activeTab.result?.rows?.length) {
            toast.info(t('db:sql.noResultToExport'))
            return
        }
        const cols = activeTab.result.columns || []
        const csv = [
            cols.join(','),
            ...activeTab.result.rows.map((r) =>
                cols.map((c) => JSON.stringify(r[c] ?? '')).join(',')
            ),
        ].join('\n')
        void copyText(csv).then((ok) => {
            if (ok) toast.success(t('db:sql.copiedCsv'))
        })
    }

    const planTreeData = useMemo(() => {
        if (!activeTab.explainResult?.treeData) return []
        return activeTab.explainResult.treeData
    }, [activeTab.explainResult])

    return (
        <div className={s.sqlWrap}>
            {/* 多查询 Tab 栏 */}
            <TabBar
                items={tabItems}
                activeKey={activeTabId}
                onChange={setActiveTabId}
                onClose={handleCloseTab}
                onCloseAll={handleCloseAllTabs}
                onCloseLeft={handleCloseLeftTabs}
                onCloseRight={handleCloseRightTabs}
                size="small"
                className={s.tabBar}
                extraRight={
                    <Tooltip content={t('db:sql.newQueryTooltip')}>
                        <Button
                            variant="ghost"
                            size="sm"
                            style={{
                                width: 26,
                                height: 26,
                                padding: 0,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                            icon={<Plus size={13} />}
                            onClick={handleAddTab}
                        />
                    </Tooltip>
                }
            />

            {/* SQL 编辑区 */}
            <div className={s.editorContainer}>
                <CodeEditor
                    value={activeTab.sql}
                    lang="sql"
                    bordered={false}
                    height="180px"
                    placeholder={
                        placeholder || t('db:sql.defaultInputPlaceholder', { dialect: dialect.toUpperCase() })
                    }
                    onChange={(val) => updateActiveTab({ sql: val })}
                    onModEnter={handleRunSql}
                />
            </div>

            {/* 快捷操作栏 */}
            <div className={s.runBar}>
                <Inline gap={8}>
                    <Button
                        variant="primary"
                        icon={<Play size={14} />}
                        loading={running}
                        onClick={handleRunSql}
                    >
                        {t('db:sql.runWithShortcut')}
                    </Button>
                    {adapter.explainSql && (
                        <Button
                            icon={<Sparkles size={14} />}
                            disabled={running}
                            onClick={handleExplain}
                        >
                            {t('db:sql.explainBtn')}
                        </Button>
                    )}
                </Inline>

                {activeTab.result && (
                    <Segmented
                        size="sm"
                        value={activeTab.resultMode}
                        onValueChange={(v) => updateActiveTab({ resultMode: v as any })}
                        options={[
                            {
                                label: t('db:sql.resultModeTable', { count: activeTab.result.rows?.length ?? 0 }),
                                value: 'table',
                            },
                            {
                                label: t('db:sql.resultModeExplain'),
                                value: 'explain',
                                disabled: !activeTab.explainResult,
                            },
                            {
                                label: t('db:sql.resultModeJson'),
                                value: 'json',
                                disabled: !activeTab.result.rows?.length,
                            },
                        ]}
                    />
                )}
            </div>

            {/* 结果显示区 */}
            <div className={s.resultArea}>
                {activeTab.error && (
                    <div className={s.errorBanner}>
                        <AlertCircle size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                        {activeTab.error}
                    </div>
                )}

                {activeTab.resultMode === 'table' && activeTab.result && (
                    <>
                        <div className={s.resultHead}>
                            <Inline gap={12}>
                                <span className={s.metaTag}>
                                    <Clock size={12} /> {t('db:sql.duration', { ms: activeTab.durationMs || 0 })}
                                </span>
                                <span className={s.metaTag}>
                                    <Zap size={12} /> {t('db:sql.returns', { count: activeTab.result.rows?.length ?? activeTab.result.affected ?? 0 })}
                                </span>
                            </Inline>

                            <Button size="sm" icon={<Download size={13} />} onClick={handleExportCsv}>
                                {t('db:sql.exportCsv')}
                            </Button>
                        </div>

                        <div className={s.tableWrap}>
                            <DataTable<Record<string, any>>
                                size="sm"
                                pagination={{ pageSize: 50, showSizeChanger: true }}
                                dataSource={(activeTab.result.rows || []).map((r, idx) => ({ ...r, __dtKey: idx }))}
                                rowKey="__dtKey"
                                scroll={{ x: 'max-content', y: 'calc(100vh - 420px)' }}
                                columns={(activeTab.result.columns || []).map((col) => ({
                                    title: col,
                                    dataIndex: col,
                                    key: col,
                                    render: (val) => {
                                        if (val === null || val === undefined) {
                                            return (
                                                <span
                                                    style={{
                                                        color: 'var(--text-faint)',
                                                        fontStyle: 'italic',
                                                    }}
                                                >
                                                    NULL
                                                </span>
                                            )
                                        }
                                        if (typeof val === 'object') return JSON.stringify(val)
                                        return String(val)
                                    },
                                }))}
                            />
                        </div>
                    </>
                )}

                {activeTab.resultMode === 'explain' && activeTab.explainResult && (
                    <div className={s.explainTreeWrap}>
                        {planTreeData.length > 0 ? (
                            <PlanTreeNodes nodes={planTreeData} />
                        ) : activeTab.explainResult.tableResult ? (
                            <DataTable<Record<string, any>>
                                size="sm"
                                pagination={false}
                                dataSource={activeTab.explainResult.tableResult.rows.map((r: any, idx: number) => ({ ...r, __dtKey: idx }))}
                                rowKey="__dtKey"
                                columns={activeTab.explainResult.tableResult.columns.map(
                                    (col: string) => ({
                                        title: col,
                                        dataIndex: col,
                                        key: col,
                                    })
                                )}
                            />
                        ) : (
                            <pre style={{ padding: 12, fontFamily: 'monospace', fontSize: 12 }}>
                                {JSON.stringify(activeTab.explainResult.raw, null, 2)}
                            </pre>
                        )}
                    </div>
                )}

                {activeTab.resultMode === 'json' && activeTab.result && (
                    <pre className={s.jsonWrap}>
                        {JSON.stringify(activeTab.result.rows, null, 2)}
                    </pre>
                )}

                {!activeTab.result && !activeTab.error && !activeTab.explainResult && (
                    <div className={s.emptyTip}>
                        <FileCode size={36} opacity={0.3} />
                        <span>{t('db:sql.emptyHint')}</span>
                    </div>
                )}
            </div>
        </div>
    )
}
