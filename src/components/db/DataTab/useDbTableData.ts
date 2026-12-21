import { saveRows } from '../adapters/saveRows'
import { protectDrafts } from './drafts'
import { useState, useMemo, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '@/components/ui'
import { isSameCellValue, coerceCellValue } from '@/utils'
import { ColumnFilterState } from '@/components/ColumnFilterPopover'
import { DbAdapter } from '../types'

interface UseDbTableDataParams {
    scope: string
    tabKey: string
    adapter: DbAdapter
    pkList: string[]
    loadStructure: () => Promise<void>
    loadDDL: () => Promise<void>
}

export function useDbTableData({ adapter, pkList, scope, tabKey }: UseDbTableDataParams) {
    const { t } = useTranslation(['db', 'common'])

    const [loading, setLoading] = useState(false)
    const [rows, setRows] = useState<Record<string, any>[]>([])
    const [columns, setColumns] = useState<string[]>([])
    const [totalRows, setTotalRows] = useState(0)
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(100)
    const [filters, setFilters] = useState<Record<string, ColumnFilterState>>({})
    const [sortCol, setSortCol] = useState('')
    const [sortOrder, setSortOrder] = useState<'ASC' | 'DESC'>('ASC')
    const [countingRows, setCountingRows] = useState(false)
    const loadDataReqIdRef = useRef(0)

    const [colWidths, setColWidths] = useState<Record<string, number>>({})
    const [editingCell, setEditingCell] = useState<{ rowIdx: number; col: string } | null>(null)
    const [rowDrafts, setRowDrafts] = useState<Record<number, Record<string, any>>>({})
    const [newRows, setNewRows] = useState<Record<string, any>[]>([])
    const [editingNewCell, setEditingNewCell] = useState<{ rowIdx: number; col: string } | null>(null)
    const [saving, setSaving] = useState(false)
    const [unknown, setUnknown] = useState(false)
    const [completed, setCompleted] = useState(0)
    const [queryError, setQueryError] = useState('')
    const writing = useRef(false)
    const rowsRef = useRef(rows)
    rowsRef.current = rows
    const protect = useCallback(() => protectDrafts(scope, [tabKey]), [scope, tabKey])

    const activeWhere = useMemo(() => adapter.buildWhereClause(filters), [filters, adapter])
    const activeFilterEntries = useMemo(() => Object.entries(filters).filter(([, f]) => !!f), [filters])
    const dirtyCount = Object.keys(rowDrafts).length + newRows.length

    const handleColResize = useCallback((key: string, newWidth: number) => {
        setColWidths((prev) => ({ ...prev, [key]: newWidth }))
    }, [])

    const fetchPage = useCallback(
        async (
            targetPage = page,
            targetSize = pageSize,
            where = activeWhere,
            targetSortCol = sortCol,
            targetSortOrder = sortOrder
        ) => {
            const reqId = ++loadDataReqIdRef.current
            setLoading(true)
            setQueryError('')
            try {
                const res = await adapter.loadData({
                    page: targetPage,
                    pageSize: targetSize,
                    where,
                    sortCol: targetSortCol,
                    sortOrder: targetSortOrder,
                })
                if (reqId !== loadDataReqIdRef.current) return
                setColumns(res.columns || [])
                setRows(res.rows || [])
                setCompleted(0)

                setCountingRows(true)
                adapter
                    .countData(where)
                    .then((cnt) => {
                        if (reqId === loadDataReqIdRef.current) setTotalRows(cnt)
                    })
                    .catch(() => {
                        if (reqId === loadDataReqIdRef.current) setTotalRows(0)
                    })
                    .finally(() => {
                        if (reqId === loadDataReqIdRef.current) setCountingRows(false)
                    })
            } catch (e: any) {
                if (reqId !== loadDataReqIdRef.current) return
                setQueryError(String(e.message || e))
                toast.error(t('db:dataTab.queryFail', { msg: e.message || e, defaultValue: '查询数据失败: ' + (e.message || e) }))
            } finally {
                if (reqId === loadDataReqIdRef.current) setLoading(false)
            }
        },
        [adapter, page, pageSize, activeWhere, sortCol, sortOrder, t]
    )

    const loadData = useCallback(async (target = page, size = pageSize, where = activeWhere) => {
        if (!await protect()) return
        setPage(target)
        setPageSize(size)
        await fetchPage(target, size, where)
    }, [page, pageSize, activeWhere, protect, fetchPage])

    const applyFilters = useCallback(async (next: Record<string, ColumnFilterState>) => {
        if (!await protect()) return
        setFilters(next)
        setPage(1)
        await fetchPage(1, pageSize, adapter.buildWhereClause(next))
    }, [protect, pageSize, adapter, fetchPage])

    const handleFilterChange = useCallback((col: string, filter: ColumnFilterState | null) => {
        const next = { ...filters }
        if (filter) next[col] = filter
        else delete next[col]
        void applyFilters(next)
    }, [filters, applyFilters])

    const handleClearAllFilters = useCallback(() => applyFilters({}), [applyFilters])

    const handleHeaderSort = useCallback(async (col: string) => {
        if (!await protect()) return
        const nextCol = sortCol === col && sortOrder === 'DESC' ? '' : col
        const order = sortCol === col && sortOrder === 'ASC' ? 'DESC' : 'ASC'
        setSortCol(nextCol)
        setSortOrder(order)
        setPage(1)
        await fetchPage(1, pageSize, activeWhere, nextCol, order)
    }, [sortCol, sortOrder, pageSize, activeWhere, protect, fetchPage])

    const handleCommitCell = useCallback(
        (rowIdx: number, col: string, val: any, isNull: boolean) => {
            setEditingCell(null)
            const origVal = rows[rowIdx]?.[col]
            const newVal = isNull ? null : val
            if (isSameCellValue(origVal, newVal)) {
                setRowDrafts((prev) => {
                    const next = { ...prev }
                    if (next[rowIdx]) {
                        next[rowIdx] = { ...next[rowIdx] }
                        delete next[rowIdx][col]
                        if (Object.keys(next[rowIdx]).length === 0) delete next[rowIdx]
                    }
                    return next
                })
                return
            }
            const coerced = coerceCellValue(origVal, val, isNull)
            setRowDrafts((prev) => ({
                ...prev,
                [rowIdx]: { ...(prev[rowIdx] || {}), [col]: coerced },
            }))
        },
        [rows]
    )

    const handleCommitNewCell = useCallback((rowIdx: number, col: string, val: any, isNull: boolean) => {
        setEditingNewCell(null)
        setNewRows((prev) => {
            const next = [...prev]
            next[rowIdx] = { ...next[rowIdx], [col]: isNull ? null : val }
            return next
        })
    }, [])

    const handleSaveAll = useCallback(
        async (drafts = rowDrafts, additions = newRows, reload = true) => {
            if (writing.current || unknown || loading) return false
            if (!pkList.length && Object.keys(drafts).length) {
                toast.error(t('db:dataTab.noPkForUpdate'))
                return false
            }
            writing.current = true
            setSaving(true)
            setEditingCell(null)
            setEditingNewCell(null)
            try {
                const result = await saveRows(adapter, rows, pkList, drafts, additions, t('db:workspace.blankRow'))
                const remaining = { ...drafts }
                const committed = rows.slice()
                for (const idx of result.updated) {
                    committed[idx] = { ...rows[idx], ...drafts[idx] }
                    delete remaining[idx]
                }
                rowsRef.current = committed
                setRows(committed)
                setRowDrafts(remaining)
                setNewRows(additions.slice(result.inserted))
                setUnknown(result.unknown)
                if (result.error) {
                    setCompleted(prev => prev + result.updated.length + result.inserted)
                    toast.error(t('db:dataTab.saveFail', { msg: result.error }))
                    return false
                }
                setCompleted(0)
                toast.success(t('db:dataTab.saveSuccess'))
                if (reload) await fetchPage()
                return true
            } finally {
                writing.current = false
                setSaving(false)
            }
        },
        [rowDrafts, newRows, pkList, adapter, rows, loading, unknown, fetchPage, t]
    )

    const handleSaveCellInline = useCallback(
        (rowIdx: number, col: string, val: any, isNull: boolean) => {
            setEditingCell(null)
            const origVal = rows[rowIdx]?.[col]
            const newVal = isNull ? null : val
            let nextDrafts = { ...rowDrafts }
            if (isSameCellValue(origVal, newVal)) {
                if (nextDrafts[rowIdx]) {
                    const rowCopy = { ...nextDrafts[rowIdx] }
                    delete rowCopy[col]
                    if (Object.keys(rowCopy).length === 0) delete nextDrafts[rowIdx]
                    else nextDrafts[rowIdx] = rowCopy
                }
            } else {
                const coerced = coerceCellValue(origVal, val, isNull)
                nextDrafts = { ...nextDrafts, [rowIdx]: { ...(nextDrafts[rowIdx] || {}), [col]: coerced } }
            }
            setRowDrafts(nextDrafts)
            void handleSaveAll(nextDrafts, newRows)
        },
        [rows, rowDrafts, newRows, handleSaveAll]
    )

    const handleSaveNewCellInline = useCallback(
        (rowIdx: number, col: string, val: any, isNull: boolean) => {
            setEditingNewCell(null)
            const nextNewRows = [...newRows]
            nextNewRows[rowIdx] = { ...nextNewRows[rowIdx], [col]: isNull ? null : val }
            setNewRows(nextNewRows)
            void handleSaveAll(rowDrafts, nextNewRows)
        },
        [newRows, rowDrafts, handleSaveAll]
    )

    const handleDiscardAll = useCallback(() => {
        setCompleted(0)
        setUnknown(false)
        setRowDrafts({})
        setNewRows([])
        setEditingCell(null)
        setEditingNewCell(null)
    }, [])

    const handleDeleteRow = useCallback(
        async (rowIdx: number) => {
            if (writing.current || unknown) return
            if (pkList.length === 0) {
                toast.error(t('db:dataTab.noPkForDelete'))
                return
            }
            if (!await protect()) return
            const target = rowsRef.current[rowIdx]
            if (!target) return
            try {
                setSaving(true)
                await adapter.deleteRow(target, pkList)
                toast.success(t('db:dataTab.deleteRowSuccess'))
                await fetchPage()
            } catch (e: any) {
                toast.error(t('db:dataTab.deleteRowFail', { msg: e.message || e }))
            } finally {
                setSaving(false)
            }
        },
        [pkList, adapter, unknown, protect, fetchPage, t]
    )

    // F-04: Initialize new row as {} so untouched columns stay undefined (preserving AUTO_INCREMENT/SERIAL/DEFAULT)
    const handleAddNewRow = useCallback(() => {
        setNewRows((prev) => [...prev, {}])
    }, [])

    const handleExport = useCallback(
        async (mode: 'csv' | 'json') => {
            if (!adapter.exportToFile) {
                toast.info(t('db:dataTab.unsupportedExport'))
                return
            }
            try {
                const savedPath = await adapter.exportToFile(mode, 0)
                if (savedPath) toast.success(t('db:dataTab.exportSuccess', { path: savedPath }))
            } catch (e: any) {
                toast.error(t('db:dataTab.exportFail', { msg: e.message || e }))
            }
        },
        [adapter, t]
    )

    const resetQueryState = useCallback(() => {
        setFilters({})
        setSortCol('')
        setSortOrder('ASC')
        setPage(1)
    }, [])

    return {
        unknown, setUnknown, completed, queryError,
        loading,
        rows,
        columns,
        totalRows,
        page,
        setPage,
        pageSize,
        setPageSize,
        filters,
        sortCol,
        sortOrder,
        countingRows,
        colWidths,
        setColWidths,
        editingCell,
        setEditingCell,
        rowDrafts,
        newRows,
        setNewRows,
        editingNewCell,
        setEditingNewCell,
        saving,
        activeWhere,
        activeFilterEntries,
        dirtyCount,
        handleColResize,
        loadData,
        handleFilterChange,
        handleClearAllFilters,
        handleHeaderSort,
        handleCommitCell,
        handleCommitNewCell,
        handleSaveAll,
        handleSaveCellInline,
        handleSaveNewCellInline,
        handleDiscardAll,
        handleDeleteRow,
        handleAddNewRow,
        handleExport,
        resetQueryState,
    }
}
