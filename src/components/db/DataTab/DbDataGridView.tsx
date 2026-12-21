import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Pagination, Modal, Button, Inline, type DropdownItem, toast } from '@/components/ui'
import dropdownStyles from '@/components/ui/Dropdown.module.less'
import { Copy, Code, Slash, CopyPlus, Trash2, Loader2, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-react'
import { copyText } from '@/utils'
import ResizableTable, { ColDef, calcColWidthFromName, numericColumns, rowNumberColumn } from '@/components/ResizableTable'
import ColumnFilterPopover, { ColumnFilterState } from '@/components/ColumnFilterPopover'
import { buildInsertSql, buildUpdateSql } from '@/utils/sqlExport'
import CellEditorInline from '@/components/common/CellEditorInline'
import { DbAdapter } from '../types'
import s from './DbDataTab.module.less'

function cellTitle(value: string, hint: string) {
    if (!value) return hint
    return (value.length > 1000 ? value.slice(0, 1000) + '…' : value) + '\n' + hint
}

interface DbNewRowProps {
    nIdx: number
    newRow: Record<string, any>
    columns: string[]
    numeric: ReadonlySet<string>
    editingCol: string | null
    onStartEdit: (rowIdx: number, col: string) => void
    onCommitCell: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onSaveCell: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onCancelEdit: () => void
    onContextMenu: (e: React.MouseEvent, rowIdx: number, colKey?: string, isNewRow?: boolean) => void
    cellEditTooltip: string
}

const DbNewRow = React.memo(function DbNewRow({
    nIdx,
    newRow,
    columns,
    numeric,
    editingCol,
    onStartEdit,
    onCommitCell,
    onSaveCell,
    onCancelEdit,
    onContextMenu,
    cellEditTooltip,
}: DbNewRowProps) {
    return (
        <tr className={s.rowNew} onContextMenu={(e) => onContextMenu(e, nIdx, undefined, true)}>
            <td
                onContextMenu={(e) => onContextMenu(e, nIdx, undefined, true)}
            >
                +
            </td>
            {columns.map((c) => {
                const isEditing = editingCol === c
                const val = newRow[c]
                return (
                    <td
                        key={c}
                        data-numeric={numeric.has(c) || undefined}
                        onClick={() => !isEditing && onStartEdit(nIdx, c)}
                        onContextMenu={(e) => onContextMenu(e, nIdx, c, true)}
                        title={isEditing ? undefined : cellTitle(String(val ?? ''), cellEditTooltip)}
                    >
                        {isEditing ? (
                            <CellEditorInline
                                value={val !== undefined && val !== null ? String(val) : ''}
                                isNull={val === null}
                                onCommit={(v, isN) => onCommitCell(nIdx, c, v, isN)}
                                onSave={(v, isN) => onSaveCell(nIdx, c, v, isN)}
                                onCancel={onCancelEdit}
                            />
                        ) : val === null ? (
                            <span data-null>NULL</span>
                        ) : val !== undefined ? (
                            String(val)
                        ) : (
                            <span data-null>DEFAULT</span>
                        )}
                    </td>
                )
            })}
        </tr>
    )
})

interface DbDataRowProps {
    rIdx: number
    rowNum: number
    row: Record<string, any>
    rowDraft?: Record<string, any>
    columns: string[]
    numeric: ReadonlySet<string>
    editingCol: string | null
    onStartEdit: (rowIdx: number, col: string) => void
    onCommitCell: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onSaveCell: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onCancelEdit: () => void
    onContextMenu: (e: React.MouseEvent, rowIdx: number, colKey?: string, isNewRow?: boolean) => void
    cellEditTooltip: string
}

const DbDataRow = React.memo(function DbDataRow({
    rIdx,
    rowNum,
    row,
    rowDraft,
    columns,
    numeric,
    editingCol,
    onStartEdit,
    onCommitCell,
    onSaveCell,
    onCancelEdit,
    onContextMenu,
    cellEditTooltip,
}: DbDataRowProps) {
    return (
        <tr onContextMenu={(e) => onContextMenu(e, rIdx, undefined, false)}>
            <td onContextMenu={(e) => onContextMenu(e, rIdx, undefined, false)}>
                {rowNum}
            </td>
            {columns.map((c) => {
                const isEditing = editingCol === c
                const isCellDirty = rowDraft !== undefined && rowDraft[c] !== undefined
                const val = isCellDirty ? rowDraft[c] : row[c]
                const isNull = val === null || val === undefined
                const display = isNull ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val)

                return (
                    <td
                        key={c}
                        data-numeric={numeric.has(c) || undefined}
                        className={isCellDirty ? s.cellDirty : undefined}
                        onClick={() => !isEditing && onStartEdit(rIdx, c)}
                        onContextMenu={(e) => onContextMenu(e, rIdx, c, false)}
                        title={isEditing ? undefined : cellTitle(display, cellEditTooltip)}
                    >
                        {isEditing ? (
                            <CellEditorInline
                                value={isNull ? '' : String(val)}
                                isNull={isNull}
                                onCommit={(v, isN) => onCommitCell(rIdx, c, v, isN)}
                                onSave={(v, isN) => onSaveCell(rIdx, c, v, isN)}
                                onCancel={onCancelEdit}
                            />
                        ) : isNull ? (
                            <span data-null>NULL</span>
                        ) : (
                            display
                        )}
                    </td>
                )
            })}
        </tr>
    )
})

interface DbDataGridViewProps {
    adapter: DbAdapter
    tableName: string
    loading: boolean
    countingRows: boolean
    rows: Record<string, any>[]
    newRows: Record<string, any>[]
    setNewRows: React.Dispatch<React.SetStateAction<Record<string, any>[]>>
    columns: string[]
    pkList: string[]
    fkList: string[]
    totalRows: number
    page: number
    pageSize: number
    activeWhere: string
    filters: Record<string, ColumnFilterState>
    sortCol: string
    sortOrder: 'ASC' | 'DESC'
    colWidths: Record<string, number>
    rowDrafts: Record<number, Record<string, any>>
    editingCell: { rowIdx: number; col: string } | null
    setEditingCell: React.Dispatch<React.SetStateAction<{ rowIdx: number; col: string } | null>>
    editingNewCell: { rowIdx: number; col: string } | null
    setEditingNewCell: React.Dispatch<React.SetStateAction<{ rowIdx: number; col: string } | null>>
    onColResize: (key: string, newWidth: number) => void
    onHeaderSort: (colName: string) => void
    onFilterChange: (col: string, filter: ColumnFilterState | null) => void
    onCommitCell: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onSaveCellInline: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onCommitNewCell: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onSaveNewCellInline: (rowIdx: number, col: string, val: any, isNull: boolean) => void
    onDeleteRow: (rowIdx: number) => Promise<void>
    onPageChange: (p: number, size: number) => void
}

export default function DbDataGridView({
    adapter, tableName, loading, countingRows, rows, newRows, setNewRows, columns, pkList, fkList,
    totalRows, page, pageSize, filters, sortCol, sortOrder, colWidths, rowDrafts,
    editingCell, setEditingCell, editingNewCell, setEditingNewCell,
    onColResize, onHeaderSort, onFilterChange, onCommitCell, onSaveCellInline,
    onCommitNewCell, onSaveNewCellInline, onDeleteRow, onPageChange,
}: DbDataGridViewProps) {
    const { t } = useTranslation(['db', 'common'])

    const [deleteConfirm, setDeleteConfirm] = useState<{ rowIdx: number; pkSummary: string } | null>(null)
    const [deletingRow, setDeletingRow] = useState(false)
    const contextMenuRef = useRef<HTMLDivElement | null>(null)

    const [contextMenu, setContextMenu] = useState<{
        open: boolean
        x: number
        y: number
        rowIdx: number
        colKey?: string
        isNewRow?: boolean
    } | null>(null)

    useEffect(() => {
        if (!contextMenu?.open) return
        const onDocDown = (e: MouseEvent) => {
            if (contextMenuRef.current?.contains(e.target as Node)) return
            setContextMenu(null)
        }
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setContextMenu(null)
        }
        document.addEventListener('mousedown', onDocDown)
        window.addEventListener('keydown', onKey)
        return () => {
            document.removeEventListener('mousedown', onDocDown)
            window.removeEventListener('keydown', onKey)
        }
    }, [contextMenu?.open])

    const handleCellContextMenu = useCallback(
        (e: React.MouseEvent, rowIdx: number, colKey?: string, isNewRow = false) => {
            e.preventDefault()
            e.stopPropagation()
            setContextMenu({ open: true, x: e.clientX, y: e.clientY, rowIdx, colKey, isNewRow })
        },
        []
    )

    const handleStartEdit = useCallback((rowIdx: number, col: string) => setEditingCell({ rowIdx, col }), [setEditingCell])
    const handleCancelEdit = useCallback(() => setEditingCell(null), [setEditingCell])
    const handleStartNewEdit = useCallback((rowIdx: number, col: string) => setEditingNewCell({ rowIdx, col }), [setEditingNewCell])
    const handleCancelNewEdit = useCallback(() => setEditingNewCell(null), [setEditingNewCell])

    const getContextMenuItems = (): DropdownItem[] => {
        if (!contextMenu) return []
        const { rowIdx, colKey, isNewRow } = contextMenu
        const targetRow = isNewRow ? newRows[rowIdx] : rows[rowIdx]
        if (!targetRow) return []

        // F1-14: Never merge rowDrafts[rowIdx] onto newRows[rowIdx]
        const fullRow: Record<string, any> = isNewRow ? { ...targetRow } : { ...targetRow, ...(rowDrafts[rowIdx] || {}) }
        const items: DropdownItem[] = []

        if (colKey) {
            const currentVal = fullRow[colKey]
            const valStr = currentVal === null || currentVal === undefined ? '' : String(currentVal)
            items.push({
                key: 'copy-cell',
                icon: <Copy size={13} />,
                label: t('db:dataTab.copyCell', { col: colKey }),
                onClick: async () => {
                    if (await copyText(valStr)) toast.success(t('db:dataTab.copyCellSuccess'))
                },
            })
        }

        items.push({
            key: 'copy-insert',
            icon: <Code size={13} />,
            label: t('db:dataTab.copyInsert'),
            onClick: async () => {
                const sql = buildInsertSql({ dialect: adapter.dialect, table: tableName, columns, rowData: fullRow })
                if (await copyText(sql)) toast.success(t('db:dataTab.copyInsertSuccess'))
            },
        })

        if (!isNewRow && pkList.length > 0) {
            items.push({
                key: 'copy-update',
                icon: <Code size={13} />,
                label: t('db:dataTab.copyUpdate'),
                onClick: async () => {
                    const sql = buildUpdateSql({ dialect: adapter.dialect, table: tableName, columns, rowData: fullRow, pkList })
                    if (await copyText(sql)) toast.success(t('db:dataTab.copyUpdateSuccess'))
                },
            })
        }

        items.push({
            key: 'copy-json',
            icon: <Code size={13} />,
            label: t('db:dataTab.copyJson'),
            onClick: async () => {
                if (await copyText(JSON.stringify(fullRow, null, 2))) toast.success(t('db:dataTab.copyJsonSuccess'))
            },
        })

        items.push({ key: 'div-1', divider: true })

        items.push({
            key: 'clone-row',
            icon: <CopyPlus size={13} />,
            label: t('db:dataTab.cloneRow'),
            onClick: () => {
                const cloned: Record<string, any> = { ...fullRow }
                pkList.forEach((pk) => {
                    cloned[pk] = undefined
                })
                setNewRows((prev) => [cloned, ...prev])
                toast.success(t('db:dataTab.cloneRowSuccess'))
            },
        })

        if (colKey) {
            items.push({
                key: 'set-null',
                icon: <Slash size={13} />,
                label: t('db:dataTab.setNull'),
                onClick: () => {
                    if (isNewRow) onCommitNewCell(rowIdx, colKey, '', true)
                    else onCommitCell(rowIdx, colKey, '', true)
                    toast.info(t('db:dataTab.setNullSuccess', { col: colKey }))
                },
            })
        }

        items.push({ key: 'div-2', divider: true })

        if (isNewRow) {
            items.push({
                key: 'delete-row',
                icon: <Trash2 size={13} />,
                danger: true,
                label: t('db:dataTab.removeDraft'),
                onClick: () => setNewRows((prev) => prev.filter((_, i) => i !== rowIdx)),
            })
        } else {
            items.push({
                key: 'delete-row',
                icon: <Trash2 size={13} />,
                danger: true,
                disabled: pkList.length === 0,
                label: pkList.length === 0 ? t('db:dataTab.deleteRowNoPk') : t('db:dataTab.deleteRow'),
                onClick: () => {
                    if (pkList.length === 0) {
                        toast.warning(t('db:dataTab.noPkForDeletePhysical'))
                        return
                    }
                    const pkSummary = pkList.map((pk) => `${pk} = ${targetRow[pk]}`).join(', ')
                    setDeleteConfirm({ rowIdx, pkSummary })
                },
            })
        }

        return items
    }

    const numeric = useMemo(() => numericColumns(columns, rows), [columns, rows])
    const dataCols: ColDef[] = useMemo(() => {
        return [
            rowNumberColumn('__rownum__', page * pageSize),
            ...columns.map((c): ColDef => {
                const isPk = pkList.includes(c)
                const isFk = fkList.includes(c)
                const isSorted = sortCol === c
                const activeFilter = filters[c]
                const headerMinW = calcColWidthFromName(c, { isPk, isFk, hasFilter: true, minWidth: 95 })
                return {
                    key: c,
                    align: numeric.has(c) ? 'right' : 'left',
                    sort: isSorted ? (sortOrder === 'ASC' ? 'ascending' : 'descending') : undefined,
                    isPk,
                    isFk,
                    hasFilter: true,
                    label: (
                        <div className={s.headerCol}>
                            <button
                                type="button"
                                className={s.sortButton}
                                onClick={() => onHeaderSort(c)}
                                title={isSorted
                                    ? t('db:dataTab.sortAscDesc', { col: c, order: sortOrder === 'ASC' ? t('db:dataTab.asc') : t('db:dataTab.desc') })
                                    : t('db:dataTab.sortClick', { col: c })}
                            >
                                <span className={s.headerColText}>{c}</span>
                                {isFk && <span className={s.fkBadge}>FK</span>}
                                <span className={isSorted ? s.sortActive : s.sortIdle}>
                                    {isSorted ? (sortOrder === 'ASC' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} />}
                                </span>
                            </button>
                            <ColumnFilterPopover col={c} activeFilter={activeFilter} onApply={(f) => onFilterChange(c, f)} />
                        </div>
                    ),
                    width: colWidths[c],
                    minWidth: headerMinW,
                }
            }),
        ]
    }, [columns, pkList, fkList, colWidths, sortCol, sortOrder, filters, page, pageSize, numeric, onHeaderSort, onFilterChange, t])

    const cellEditTooltip = t('db:dataTab.cellEditTooltip')

    return (
        <>
            <ResizableTable cols={dataCols} data={rows} onColResize={onColResize} className={s.editTable}>
                <tbody>
                    {newRows.map((newRow, nIdx) => (
                        <DbNewRow
                            key={'new_' + nIdx}
                            nIdx={nIdx}
                            newRow={newRow}
                            columns={columns}
                            numeric={numeric}
                            editingCol={editingNewCell?.rowIdx === nIdx ? editingNewCell.col : null}
                            onStartEdit={handleStartNewEdit}
                            onCommitCell={onCommitNewCell}
                            onSaveCell={onSaveNewCellInline}
                            onCancelEdit={handleCancelNewEdit}
                            onContextMenu={handleCellContextMenu}
                            cellEditTooltip={cellEditTooltip}
                        />
                    ))}

                    {rows.map((row, rIdx) => (
                        <DbDataRow
                            key={rIdx}
                            rIdx={rIdx}
                            rowNum={(page - 1) * pageSize + rIdx + 1}
                            row={row}
                            rowDraft={rowDrafts[rIdx]}
                            columns={columns}
                            numeric={numeric}
                            editingCol={editingCell?.rowIdx === rIdx ? editingCell.col : null}
                            onStartEdit={handleStartEdit}
                            onCommitCell={onCommitCell}
                            onSaveCell={onSaveCellInline}
                            onCancelEdit={handleCancelEdit}
                            onContextMenu={handleCellContextMenu}
                            cellEditTooltip={cellEditTooltip}
                        />
                    ))}

                    {!rows.length && !newRows.length && (
                        <tr>
                            <td colSpan={columns.length + 1} className={s.dbEmpty}>
                                {loading ? t('db:dataTab.loadingData') : t('db:dataTab.emptyData')}
                            </td>
                        </tr>
                    )}
                </tbody>
            </ResizableTable>

            <div className={s.tablePager}>
                <span className={s.countBadge}>
                    {countingRows ? (
                        <>
                            <Loader2 size={12} className={s.spinning} style={{ color: 'var(--accent)' }} />
                            <span>{t('db:dataTab.totalRecordsCalculating', { total: totalRows > 0 ? totalRows : 0 })}</span>
                        </>
                    ) : (
                        t('db:dataTab.totalRecords', { total: totalRows })
                    )}
                </span>

                <Pagination
                    current={page}
                    pageSize={pageSize}
                    total={totalRows}
                    showSizeChanger
                    pageSizeOptions={[20, 50, 100, 200, 500]}
                    onChange={onPageChange}
                />
            </div>

            {contextMenu?.open &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        ref={contextMenuRef}
                        role="menu"
                        className={dropdownStyles.menu}
                        style={{
                            top: Math.min(contextMenu.y, window.innerHeight - 260),
                            left: Math.min(contextMenu.x, window.innerWidth - 220),
                        }}
                    >
                        {getContextMenuItems().map((item) =>
                            item.divider ? (
                                <div key={item.key} className={dropdownStyles.divider} />
                            ) : (
                                <button
                                    key={item.key}
                                    type="button"
                                    role="menuitem"
                                    disabled={item.disabled}
                                    className={`${dropdownStyles.item} ${item.danger ? dropdownStyles.danger : ''}`}
                                    onClick={() => {
                                        setContextMenu(null)
                                        item.onClick?.()
                                    }}
                                >
                                    {item.icon && <span className={dropdownStyles.itemIcon}>{item.icon}</span>}
                                    <span>{item.label}</span>
                                </button>
                            ),
                        )}
                    </div>,
                    document.body,
                )}

            <Modal
                open={!!deleteConfirm}
                onOpenChange={(next) => {
                    if (!next && !deletingRow) setDeleteConfirm(null)
                }}
                title={t('db:dataTab.deleteRowConfirmTitle')}
                width={420}
                footer={
                    <Inline gap={8} justify="end">
                        <Button onClick={() => setDeleteConfirm(null)} disabled={deletingRow}>
                            {t('common:cancel', '取消')}
                        </Button>
                        <Button
                            variant="danger"
                            loading={deletingRow}
                            onClick={async () => {
                                if (!deleteConfirm) return
                                setDeletingRow(true)
                                try {
                                    await onDeleteRow(deleteConfirm.rowIdx)
                                    setDeleteConfirm(null)
                                } finally {
                                    setDeletingRow(false)
                                }
                            }}
                        >
                            {t('common:confirmDelete', '确定删除')}
                        </Button>
                    </Inline>
                }
            >
                <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                    {deleteConfirm ? t('db:dataTab.deleteRowConfirmContent', { pk: deleteConfirm.pkSummary }) : null}
                </div>
            </Modal>
        </>
    )
}
