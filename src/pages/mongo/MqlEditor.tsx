import { useState, useEffect, useMemo, useCallback } from 'react'
import {
    Select,
    Button,
    Space,
    Tag,
    Segmented,
    Tooltip,
    Alert,
    Dropdown,
    MenuProps,
    Pagination,
    App,
} from 'antd'
import {
    Play,
    Code,
    Table as TableIcon,
    FileText,
    AlignLeft,
    Trash2,
    Copy,
    ChevronDown,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { errorMessage, copyText } from '@/utils'
import { MongoSessionInfo } from '@/types'
import CodeEditor from '@/components/CodeEditor'
import ResizableTable, { ColDef, calcColWidthFromName } from '@/components/ResizableTable'
import e from './MqlEditor.module.less'

interface Props {
    session: MongoSessionInfo
    databases: string[]
    currentDb: string
    onChangeDb: (db: string) => void
    collectionsMap?: Record<string, string[]>
}

export default function MqlEditor({ session, databases, currentDb, onChangeDb, collectionsMap = {} }: Props) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()
    const id = session.id
    const [db, setDb] = useState<string>(currentDb || databases[0] || 'admin')
    const [selectedColl, setSelectedColl] = useState<string>('')
    const [code, setCode] = useState<string>(`{\n  "find": "users",\n  "filter": {},\n  "sort": { "_id": -1 },\n  "limit": 50\n}`)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [duration, setDuration] = useState(0)

    // 执行结果状态
    const [rawResult, setRawResult] = useState<string>('')
    const [parsedResult, setParsedResult] = useState<any>(null)
    const [resultMode, setResultMode] = useState<'table' | 'json' | 'explain'>('json')
    const [explainText, setExplainText] = useState('')
    const [tablePage, setTablePage] = useState(1)
    const [tablePageSize, setTablePageSize] = useState(50)

    const templates = useMemo(() => [
        {
            key: 'find',
            label: t('mongo.mql.findTpl', 'find 查询模板'),
            content: `{\n  "find": "users",\n  "filter": {},\n  "sort": { "_id": -1 },\n  "limit": 50\n}`,
        },
        {
            key: 'aggregate',
            label: t('mongo.mql.aggregateTpl', 'aggregate 聚合管道模板'),
            content: `{\n  "aggregate": "users",\n  "pipeline": [\n    { "$match": {} },\n    { "$limit": 50 }\n  ],\n  "cursor": {}\n}`,
        },
        {
            key: 'count',
            label: t('mongo.mql.countTpl', 'count 文档计数'),
            content: `{\n  "count": "users",\n  "query": {}\n}`,
        },
        {
            key: 'distinct',
            label: t('mongo.mql.distinctTpl', 'distinct 唯一值'),
            content: `{\n  "distinct": "users",\n  "key": "status",\n  "query": {}\n}`,
        },
        {
            key: 'serverStatus',
            label: t('mongo.mql.serverStatusTpl', 'serverStatus 服务器状态'),
            content: `{\n  "serverStatus": 1\n}`,
        },
    ], [t])

    const collections = useMemo(() => {
        return collectionsMap[db] || []
    }, [collectionsMap, db])

    useEffect(() => {
        if (currentDb && currentDb !== db) {
            setDb(currentDb)
        }
    }, [currentDb])

    useEffect(() => {
        if (collections.length > 0 && !selectedColl) {
            setSelectedColl(collections[0])
        }
    }, [collections, selectedColl])

    // 格式化当前输入的 JSON
    const formatCode = () => {
        try {
            const obj = JSON.parse(code)
            setCode(JSON.stringify(obj, null, 2))
            message.success(t('mongo.mql.jsonFormatted', 'JSON 已格式化'))
        } catch {
            message.warning(t('mongo.mql.invalidJson', '当前输入不是有效的 JSON'))
        }
    }

    // 运行查询
    const handleRun = useCallback(async () => {
        if (!db) {
            message.warning(t('mongo.mql.selectDbWarn', '请先选择目标数据库'))
            return
        }
        setBusy(true)
        setError('')
        setExplainText('')
        const startTime = Date.now()

        try {
            let cmdObj: any
            try {
                cmdObj = JSON.parse(code.trim())
            } catch (err: any) {
                throw new Error(t('mongo.mql.syntaxError', { error: err.message, defaultValue: `JSON 语法解析失败: ${err.message}` }))
            }

            // 如果输入的是纯数组，且选了集合，自动包装为 aggregate
            if (Array.isArray(cmdObj)) {
                if (!selectedColl) {
                    throw new Error(t('mongo.mql.pipelineNeedColl', '当前输入为聚合管道数组，请在上方选择目标集合'))
                }
                cmdObj = {
                    aggregate: selectedColl,
                    pipeline: cmdObj,
                    cursor: {},
                }
            }

            // 如果输入的是纯 filter 对象（不含 command 动词），自动包装为 find
            const commandKeys = ['find', 'aggregate', 'count', 'distinct', 'delete', 'insert', 'update', 'serverStatus', 'ping', 'collStats', 'buildInfo', 'drop']
            const hasCmdKey = Object.keys(cmdObj).some((k) => commandKeys.includes(k))
            if (!hasCmdKey && selectedColl) {
                cmdObj = {
                    find: selectedColl,
                    filter: cmdObj,
                    limit: 50,
                }
            }

            const commandJSON = JSON.stringify(cmdObj)
            const resStr = await API.mongoRunCommand(id, db, commandJSON)
            const cost = Date.now() - startTime
            setDuration(cost)
            setRawResult(resStr)

            let parsed: any = null
            try {
                parsed = JSON.parse(resStr)
            } catch {
                parsed = resStr
            }
            setParsedResult(parsed)

            // 如果结果中有 cursor.firstBatch，优先切到 table 视图
            if (parsed?.cursor?.firstBatch && Array.isArray(parsed.cursor.firstBatch) && parsed.cursor.firstBatch.length > 0) {
                setResultMode('table')
            } else {
                setResultMode('json')
            }
        } catch (e) {
            setError(errorMessage(e))
        } finally {
            setBusy(false)
        }
    }, [code, db, id, selectedColl])

    // 执行 Explain 执行计划
    const handleExplain = async () => {
        if (!db) return
        setBusy(true)
        setError('')
        const startTime = Date.now()
        try {
            let cmdObj: any = JSON.parse(code.trim())
            // 包装成 explain 命令
            const explainCmd = {
                explain: cmdObj,
                verbosity: 'executionStats',
            }
            const resStr = await API.mongoRunCommand(id, db, JSON.stringify(explainCmd))
            setDuration(Date.now() - startTime)
            let pretty = resStr
            try {
                pretty = JSON.stringify(JSON.parse(resStr), null, 2)
            } catch {
                /* keep */
            }
            setExplainText(pretty)
            setResultMode('explain')
        } catch (e) {
            setError(errorMessage(e))
        } finally {
            setBusy(false)
        }
    }

    // 提取结果中的文档行
    const resultRows = useMemo((): any[] => {
        if (!parsedResult) return []
        if (Array.isArray(parsedResult)) return parsedResult
        if (parsedResult.cursor?.firstBatch && Array.isArray(parsedResult.cursor.firstBatch)) {
            return parsedResult.cursor.firstBatch
        }
        if (parsedResult.documents && Array.isArray(parsedResult.documents)) {
            return parsedResult.documents
        }
        return []
    }, [parsedResult])

    useEffect(() => {
        setTablePage(1)
    }, [resultRows])

    const pagedResultRows = useMemo(() => {
        const start = (tablePage - 1) * tablePageSize
        return resultRows.slice(start, start + tablePageSize)
    }, [resultRows, tablePage, tablePageSize])

    const formattedRawResult = useMemo(() => {
        if (!rawResult) return ''
        try {
            return JSON.stringify(JSON.parse(rawResult), null, 2)
        } catch {
            return rawResult
        }
    }, [rawResult])

    // 动态提取结果列
    const resultCols = useMemo((): ColDef[] => {
        if (!resultRows.length) return []
        const keySet = new Set<string>()
        resultRows.forEach((r) => {
            if (r && typeof r === 'object') {
                Object.keys(r).forEach((k) => keySet.add(k))
            }
        })
        const keys = Array.from(keySet)
        const idIdx = keys.indexOf('_id')
        if (idIdx > -1) {
            keys.splice(idIdx, 1)
            keys.unshift('_id')
        }

        const indexCol: ColDef = {
            key: '__idx',
            label: '#',
            width: 46,
            minWidth: 42,
            resizable: false,
            align: 'center',
        }

        const cols: ColDef[] = keys.map((k) => {
            const isPk = k === '_id'
            const minW = calcColWidthFromName(k, { isPk, minWidth: 85 })
            return {
                key: k,
                label: k,
                width: minW,
                minWidth: minW,
                resizable: true,
                isPk,
            }
        })
        return [indexCol, ...cols]
    }, [resultRows])

    const templateMenu: MenuProps = {
        items: templates.map((tItem) => ({
            key: tItem.key,
            label: tItem.label,
            onClick: () => {
                let text = tItem.content
                if (selectedColl && (tItem.key === 'find' || tItem.key === 'aggregate' || tItem.key === 'count' || tItem.key === 'distinct')) {
                    text = text.replace(/"users"/g, `"${selectedColl}"`)
                }
                setCode(text)
            },
        })),
    }

    return (
        <div className={e.mqlWrap}>
            {/* 顶部工具栏 */}
            <div className={e.toolbar}>
                <Space size={8}>
                    <Select
                        size="small"
                        style={{ width: 140 }}
                        value={db}
                        onChange={(v) => {
                            setDb(v)
                            onChangeDb(v)
                        }}
                        options={databases.map((d) => ({ label: d, value: d }))}
                        placeholder={t('mongo.mql.selectDbPlaceholder', '选择数据库')}
                    />
                    <Select
                        size="small"
                        style={{ width: 140 }}
                        value={selectedColl || undefined}
                        onChange={setSelectedColl}
                        options={collections.map((c) => ({ label: c, value: c }))}
                        placeholder={t('mongo.mql.selectCollPlaceholder', '选择集合')}
                        allowClear
                    />
                    <Dropdown menu={templateMenu}>
                        <Button size="small" icon={<ChevronDown size={12} />}>
                            {t('mongo.mql.cmdTemplates', '指令模板')}
                        </Button>
                    </Dropdown>
                </Space>

                <Space size={8} style={{ marginLeft: 8 }}>
                    <Tooltip title={t('mongo.mql.execTooltip', '执行当前指令 (快捷键: Ctrl + Enter)')}>
                        <Button
                            type="primary"
                            size="small"
                            icon={<Play size={12} />}
                            loading={busy}
                            onClick={handleRun}
                        >
                            {t('mongo.mql.execute', '执行')}
                        </Button>
                    </Tooltip>
                    <Button size="small" icon={<FileText size={12} />} loading={busy} onClick={handleExplain}>
                        {t('mongo.mql.explainBtn', 'Explain 执行计划')}
                    </Button>
                    <Button size="small" icon={<AlignLeft size={12} />} onClick={formatCode}>
                        {t('mongo.mql.format', '格式化')}
                    </Button>
                    <Button size="small" icon={<Trash2 size={12} />} onClick={() => setCode('{\n  \n}')}>
                        {t('mongo.mql.clear', '清空')}
                    </Button>
                </Space>

                <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                    {duration > 0 && <Tag color="geekblue">{duration}ms</Tag>}
                    {resultRows.length > 0 && <Tag color="green">{t('mongo.mql.docsCount', { count: resultRows.length, defaultValue: `${resultRows.length} 条数据` })}</Tag>}
                </div>
            </div>

            {/* 编辑区 */}
            <div className={e.editorPane}>
                <CodeEditor
                    lineNumbers={false}
                    bordered={false}
                    lang="json"
                    value={code}
                    onChange={setCode}
                    onModEnter={handleRun}
                    height="100%"
                    placeholder={t('mongo.mql.editorPlaceholder', '输入 MongoDB 数据库命令 JSON 或 MQL')}
                />
            </div>

            {/* 结果区 */}
            <div className={e.resultPane}>
                <div className={e.resultHeader}>
                    <Segmented
                        size="small"
                        value={resultMode}
                        onChange={(v) => setResultMode(v as any)}
                        options={[
                            { label: t('mongo.mql.viewTable', '表格视图'), value: 'table', icon: <TableIcon size={12} />, disabled: resultRows.length === 0 },
                            { label: t('mongo.mql.viewJson', 'JSON 响应'), value: 'json', icon: <Code size={12} /> },
                            { label: t('mongo.mql.viewExplain', '执行计划'), value: 'explain', icon: <FileText size={12} />, disabled: !explainText },
                        ]}
                    />

                    <Space size={6}>
                        {resultMode === 'json' && rawResult && (
                            <Button
                                size="small"
                                type="text"
                                icon={<Copy size={12} />}
                                onClick={async () => {
                                    if (await copyText(rawResult)) message.success(t('mongo.mql.copyJsonSuccess', '已复制 JSON 响应'))
                                }}
                            >
                                {t('mongo.mql.copyJson', '复制 JSON')}
                            </Button>
                        )}
                        {resultMode === 'explain' && explainText && (
                            <Button
                                size="small"
                                type="text"
                                icon={<Copy size={12} />}
                                onClick={async () => {
                                    if (await copyText(explainText)) message.success(t('mongo.mql.copyPlanSuccess', '已复制执行计划'))
                                }}
                            >
                                {t('mongo.mql.copyPlan', '复制计划')}
                            </Button>
                        )}
                    </Space>
                </div>

                <div className={e.resultBody}>
                    {error && (
                        <div style={{ padding: 12 }}>
                            <Alert type="error" showIcon message={error} />
                        </div>
                    )}

                    {resultMode === 'table' && resultRows.length > 0 && (
                        <>
                            <ResizableTable cols={resultCols} data={pagedResultRows}>
                                <tbody>
                                    {pagedResultRows.map((r, rIdx) => (
                                        <tr key={(tablePage - 1) * tablePageSize + rIdx}>
                                            <td style={{ textAlign: 'center', color: 'var(--text-faint)', fontSize: 11 }}>
                                                {(tablePage - 1) * tablePageSize + rIdx + 1}
                                            </td>
                                            {resultCols
                                                .filter((c) => c.key !== '__idx')
                                                .map((c) => {
                                                    const val = r[c.key]
                                                    const str =
                                                        val === null || val === undefined
                                                            ? 'null'
                                                            : typeof val === 'object'
                                                                ? JSON.stringify(val)
                                                                : String(val)
                                                    return (
                                                        <td key={c.key} title={str}>
                                                            {str}
                                                        </td>
                                                    )
                                                })}
                                        </tr>
                                    ))}
                                </tbody>
                            </ResizableTable>
                            {resultRows.length > 20 && (
                                <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '6px 12px', borderTop: '1px solid var(--border)' }}>
                                    <Pagination
                                        size="small"
                                        current={tablePage}
                                        pageSize={tablePageSize}
                                        total={resultRows.length}
                                        showSizeChanger
                                        pageSizeOptions={['20', '50', '100', '200']}
                                        onChange={(p, ps) => {
                                            setTablePage(p)
                                            setTablePageSize(ps)
                                        }}
                                    />
                                </div>
                            )}
                        </>
                    )}

                    {resultMode === 'json' && (
                        rawResult ? (
                            <pre className={e.jsonViewer}>
                                {formattedRawResult}
                            </pre>
                        ) : (
                            !error && (
                                <div className={e.emptyTip}>
                                    <span>{t('mongo.mql.noResult', '暂无执行结果')}</span>
                                    <span style={{ fontSize: 11 }}>{t('mongo.mql.noResultHint', '点击上方「执行」或按 Ctrl+Enter 运行 MQL 指令')}</span>
                                </div>
                            )
                        )
                    )}

                    {resultMode === 'explain' && explainText && (
                        <pre className={e.jsonViewer}>{explainText}</pre>
                    )}
                </div>
            </div>
        </div>
    )
}
