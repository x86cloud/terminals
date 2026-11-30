import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Button, Pagination, Space, Tag, Tooltip } from 'antd'
import { Copy, Edit, Search, Trash2 } from 'lucide-react'
import { copyText } from '@/utils'
import CodeEditor from '@/components/CodeEditor'
import ResizableTable, { ColDef, calcColWidthFromName } from '@/components/ResizableTable'
import ColumnFilterPopover, { ColumnFilterState } from '@/components/ColumnFilterPopover'
import type { ParsedMongoRow } from './useMongoDocuments'
import d from './DataTab.module.less'

interface Props {
    viewMode: 'table' | 'json'
    showBuilder: boolean
    filterText: string
    setFilterText: (v: string) => void
    projectionText: string
    setProjectionText: (v: string) => void
    sortText: string
    setSortText: (v: string) => void
    onResetBuilder: () => void
    busy: boolean
    error: string
    parsedRows: ParsedMongoRow[]
    dynamicColumns: string[]
    colWidths: Record<string, number>
    setColWidths: React.Dispatch<React.SetStateAction<Record<string, number>>>
    filters: Record<string, ColumnFilterState>
    setFilters: React.Dispatch<React.SetStateAction<Record<string, ColumnFilterState>>>
    selectedIdx: number | null
    setSelectedIdx: (idx: number | null) => void
    page: number
    pageSize: number
    total: number
    setPageSize: (size: number) => void
    runQuery: (targetPage?: number, currentLimit?: number) => Promise<void>
    openUpdate: (raw: string) => void
    deleteDoc: (raw: string) => void
    onContextMenu: (x: number, y: number, rowIdx: number, col?: string) => void
    onOpenCellModal: (colKey: string, docId: any, rawRow: ParsedMongoRow, text: string) => void
    onCopySuccess: (msg: string) => void
}

function ObjectCellPreview({
    val,
    row,
    colKey,
    inspectHint,
    onOpenCellModal,
}: {
    val: any
    row: ParsedMongoRow
    colKey: string
    inspectHint: string
    onOpenCellModal: (colKey: string, docId: any, rawRow: ParsedMongoRow, text: string) => void
}) {
    const isArr = Array.isArray(val)
    const { fullStr, preview, label } = useMemo(() => {
        let full = ''
        try {
            full = JSON.stringify(val, null, 2)
        } catch {
            full = isArr ? '[Array]' : '[Object]'
        }
        const prev = full.length > 150 ? full.slice(0, 150) + inspectHint : full
        const lbl = isArr ? `Array(${val.length})` : Object.keys(val).length ? '{ ... }' : '{}'
        return { fullStr: full, preview: prev, label: lbl }
    }, [val, isArr, inspectHint])

    return (
        <Tooltip
            title={
                <pre
                    style={{
                        margin: 0,
                        maxHeight: 180,
                        maxWidth: 420,
                        overflow: 'hidden',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-all',
                        fontSize: 11.5,
                        fontFamily: 'monospace',
                    }}
                >
                    {preview}
                </pre>
            }
            mouseEnterDelay={0.25}
        >
            <span
                className={d.jsonCell}
                onClick={(e) => {
                    e.stopPropagation()
                    onOpenCellModal(colKey, row._id, row, fullStr)
                }}
            >
                {label}
            </span>
        </Tooltip>
    )
}

const DocumentTableRow = React.memo(function DocumentTableRow({
    row,
    rIdx,
    rowNumber,
    isSelected,
    dynamicColumns,
    inspectHint,
    onSelect,
    onDoubleClick,
    onContextMenu,
    onOpenCellModal,
}: {
    row: ParsedMongoRow
    rIdx: number
    rowNumber: number
    isSelected: boolean
    dynamicColumns: string[]
    inspectHint: string
    onSelect: (idx: number) => void
    onDoubleClick: (raw: string) => void
    onContextMenu: (x: number, y: number, rowIdx: number, col?: string) => void
    onOpenCellModal: (colKey: string, docId: any, rawRow: ParsedMongoRow, text: string) => void
}) {
    return (
        <tr
            style={{
                background: isSelected ? 'var(--bg-active, rgba(59,130,246,0.08))' : undefined,
                cursor: 'pointer',
            }}
            onClick={() => onSelect(rIdx)}
            onDoubleClick={() => onDoubleClick(row.__raw)}
            onContextMenu={(e) => {
                e.preventDefault()
                onSelect(rIdx)
                onContextMenu(e.clientX, e.clientY, rIdx)
            }}
        >
            <td style={{ textAlign: 'center', color: 'var(--text-faint)', fontSize: 11, userSelect: 'none' }}>
                {rowNumber}
            </td>
            {dynamicColumns.map((colKey) => {
                const cellVal = row[colKey]
                return (
                    <td
                        key={colKey}
                        onContextMenu={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            onSelect(rIdx)
                            onContextMenu(e.clientX, e.clientY, rIdx, colKey)
                        }}
                    >
                        {cellVal === null || cellVal === undefined ? (
                            <span className={d.nullCell}>null</span>
                        ) : typeof cellVal === 'boolean' ? (
                            <Tag color={cellVal ? 'green' : 'default'}>{String(cellVal)}</Tag>
                        ) : typeof cellVal === 'number' ? (
                            <span className={d.cellText} style={{ color: '#0ea5e9' }}>{String(cellVal)}</span>
                        ) : typeof cellVal === 'object' ? (
                            <ObjectCellPreview
                                val={cellVal}
                                row={row}
                                colKey={colKey}
                                inspectHint={inspectHint}
                                onOpenCellModal={onOpenCellModal}
                            />
                        ) : (
                            <span className={d.cellText}>{String(cellVal)}</span>
                        )}
                    </td>
                )
            })}
        </tr>
    )
})

const JsonDocumentCard = React.memo(function JsonDocumentCard({
    row,
    rowNumber,
    editLabel,
    copyLabel,
    copiedLabel,
    deleteLabel,
    onEdit,
    onDelete,
    onCopySuccess,
}: {
    row: ParsedMongoRow
    rowNumber: number
    editLabel: string
    copyLabel: string
    copiedLabel: string
    deleteLabel: string
    onEdit: (raw: string) => void
    onDelete: (raw: string) => void
    onCopySuccess: (msg: string) => void
}) {
    return (
        <div className={d.jsonCard}>
            <div className={d.jsonCardHead}>
                <Space size={8}>
                    <Tag color="blue">{rowNumber}</Tag>
                    <span style={{ fontWeight: 600, color: 'var(--text)' }}>_id: {row.__idStr}</span>
                </Space>
                <Space size={4}>
                    <Tooltip title={editLabel}>
                        <Button size="small" type="text" icon={<Edit size={12} />} onClick={() => onEdit(row.__raw)} />
                    </Tooltip>
                    <Tooltip title={copyLabel}>
                        <Button
                            size="small"
                            type="text"
                            icon={<Copy size={12} />}
                            onClick={async () => {
                                if (await copyText(row.__pretty)) onCopySuccess(copiedLabel)
                            }}
                        />
                    </Tooltip>
                    <Tooltip title={deleteLabel}>
                        <Button size="small" type="text" danger icon={<Trash2 size={12} />} onClick={() => onDelete(row.__raw)} />
                    </Tooltip>
                </Space>
            </div>
            <pre className={d.jsonCardCode}>{row.__pretty}</pre>
        </div>
    )
})

export default function MongoDocumentsView({
    viewMode,
    showBuilder,
    filterText,
    setFilterText,
    projectionText,
    setProjectionText,
    sortText,
    setSortText,
    onResetBuilder,
    busy,
    error,
    parsedRows,
    dynamicColumns,
    colWidths,
    setColWidths,
    filters,
    setFilters,
    selectedIdx,
    setSelectedIdx,
    page,
    pageSize,
    total,
    setPageSize,
    runQuery,
    openUpdate,
    deleteDoc,
    onContextMenu,
    onOpenCellModal,
    onCopySuccess,
}: Props) {
    const { t } = useTranslation(['db', 'common'])
    const inspectHint = t('mongo.data.actions.inspectFull', '\n... 点击查看完整内容与编辑')

    const dataCols: ColDef[] = useMemo(() => {
        const indexCol: ColDef = { key: '__index', label: '#', width: 48, minWidth: 44, resizable: false, align: 'center' }
        const cols: ColDef[] = dynamicColumns.map((colKey) => {
            const isPk = colKey === '_id'
            const activeFilter = filters[colKey]
            const minW = calcColWidthFromName(colKey, { isPk, hasFilter: true, minWidth: 95 })
            const currentW = colWidths[colKey] ? Math.max(minW, colWidths[colKey]) : minW
            return {
                key: colKey,
                width: currentW,
                minWidth: minW,
                resizable: true,
                isPk,
                hasFilter: true,
                label: (
                    <div className={d.headerCol}>
                        {isPk && <span className={d.pkBadge}>_id</span>}
                        <span className={d.headerColText} title={colKey}>{colKey}</span>
                        <ColumnFilterPopover
                            col={colKey}
                            activeFilter={activeFilter}
                            onApply={(newFilter) => {
                                setFilters((prev) => {
                                    const next = { ...prev }
                                    if (!newFilter) delete next[colKey]
                                    else next[colKey] = newFilter
                                    return next
                                })
                            }}
                        />
                    </div>
                ),
            }
        })
        return [indexCol, ...cols]
    }, [colWidths, dynamicColumns, filters, setFilters])

    return (
        <>
            {showBuilder && (
                <div className={d.filterBuilder}>
                    <div className={d.filterGrid}>
                        <div className={d.filterField}>
                            <span className={d.filterLabel}>{t('mongo.data.filter.queryFilter', '过滤条件 Filter (JSON)')}</span>
                            <CodeEditor lang="json" height="65px" value={filterText} onChange={setFilterText} onModEnter={() => runQuery(1, pageSize)} placeholder='{"status": "active"}' />
                        </div>
                        <div className={d.filterField}>
                            <span className={d.filterLabel}>{t('mongo.data.filter.projection', '投影 Projection (可选)')}</span>
                            <CodeEditor lang="json" height="65px" value={projectionText} onChange={setProjectionText} onModEnter={() => runQuery(1, pageSize)} placeholder='{"name": 1, "_id": 0}' />
                        </div>
                        <div className={d.filterField}>
                            <span className={d.filterLabel}>{t('mongo.data.filter.sort', '排序 Sort (可选)')}</span>
                            <CodeEditor lang="json" height="65px" value={sortText} onChange={setSortText} onModEnter={() => runQuery(1, pageSize)} placeholder='{"createdAt": -1}' />
                        </div>
                        <div className={d.filterActions}>
                            <span className={d.filterLabelPlaceholder}>&nbsp;</span>
                            <div className={d.actionButtonGroup}>
                                <Button type="primary" size="small" icon={<Search size={12} />} loading={busy} onClick={() => runQuery(1, pageSize)} className={d.queryBtn}>
                                    {t('mongo.data.filter.run', '执行查询')}
                                </Button>
                                <Button size="small" onClick={onResetBuilder} className={d.resetBtn}>
                                    {t('mongo.data.filter.reset', '重置全部')}
                                </Button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <div className={d.viewArea}>
                {error && (
                    <div style={{ padding: '8px 12px' }}>
                        <Alert type="error" showIcon message={error} />
                    </div>
                )}

                {viewMode === 'table' && (
                    parsedRows.length === 0 && !busy ? (
                        <div style={{ textAlign: 'center', padding: '60px 0', color: 'var(--text-faint)', fontSize: 13 }}>
                            {t('mongo.data.actions.emptyDocsMatch', '暂无文档（或当前过滤条件无匹配数据）')}
                        </div>
                    ) : (
                        <ResizableTable
                            cols={dataCols}
                            data={parsedRows}
                            onColResize={(colKey, newW) => setColWidths((prev) => ({ ...prev, [colKey]: newW }))}
                        >
                            <tbody>
                                {parsedRows.map((row, rIdx) => (
                                    <DocumentTableRow
                                        key={row.__idStr + '_' + rIdx}
                                        row={row}
                                        rIdx={rIdx}
                                        rowNumber={(page - 1) * pageSize + rIdx + 1}
                                        isSelected={selectedIdx === rIdx}
                                        dynamicColumns={dynamicColumns}
                                        inspectHint={inspectHint}
                                        onSelect={setSelectedIdx}
                                        onDoubleClick={openUpdate}
                                        onContextMenu={onContextMenu}
                                        onOpenCellModal={onOpenCellModal}
                                    />
                                ))}
                            </tbody>
                        </ResizableTable>
                    )
                )}

                {viewMode === 'json' && (
                    <div className={d.jsonViewWrap}>
                        {parsedRows.map((row, rIdx) => (
                            <JsonDocumentCard
                                key={row.__idStr + '_' + rIdx}
                                row={row}
                                rowNumber={(page - 1) * pageSize + rIdx + 1}
                                editLabel={t('mongo.data.actions.editDoc', '编辑')}
                                copyLabel={t('mongo.data.actions.copyDocJson', '复制 JSON')}
                                copiedLabel={t('mongo.data.actions.copiedDocJson', '已复制文档 JSON')}
                                deleteLabel={t('mongo.data.actions.deleteDoc', '删除文档')}
                                onEdit={openUpdate}
                                onDelete={deleteDoc}
                                onCopySuccess={onCopySuccess}
                            />
                        ))}
                    </div>
                )}

                <div className={d.paginationFooter}>
                    <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                        {t('mongo.data.actions.pageFooter', { total, pageSize, defaultValue: `共 ${total} 条文档 · 每页 ${pageSize} 条` })}
                    </span>
                    <Pagination
                        size="small"
                        current={page}
                        pageSize={pageSize}
                        total={total}
                        disabled={busy}
                        showSizeChanger
                        pageSizeOptions={['10', '20', '50', '100', '200']}
                        onChange={(p, size) => {
                            setPageSize(size)
                            runQuery(p, size)
                        }}
                    />
                </div>
            </div>
        </>
    )
}
