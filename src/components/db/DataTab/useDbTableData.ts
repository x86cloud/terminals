import { useState, useMemo, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { App } from 'antd'
import { isSameCellValue, coerceCellValue } from '@/utils'
import { ColumnFilterState } from '@/components/ColumnFilterPopover'
import { DbAdapter } from '../types'

interface UseDbTableDataParams {
    adapter: DbAdapter
    pkList: string[]
    loadStructure: () => Promise<void>
    loadDDL: () => Promise<void>
}

export function useDbTableData({ adapter, pkList }: UseDbTableDataParams) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()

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

    const activeWhere = useMemo(() => adapter.buildWhereClause(filters), [filters, adapter])
    const activeFilterEntries = useMemo(() => Object.entries(filters).filter(([, f]) => !!f), [filters])
    const dirtyCount = Object.keys(rowDrafts).length + newRows.length

    const handleColResize = useCallback((key: string, newWidth: number) => {
        setColWidths((prev) => ({ ...prev, [key]: newWidth }))
    }, [])

    const loadData = useCallback(
        async (
            targetPage = page,
            targetSize = pageSize,
            where = activeWhere,
            targetSortCol = sortCol,
            targetSortOrder = sortOrder
        ) => {
            const reqId = ++loadDataReqIdRef.current
            setLoading(true)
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
                setRowDrafts({})
                setNewRows([])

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
                message.error(t('db:dataTab.queryFail', { msg: e.message || e, defaultValue: '查询数据失败: ' + (e.message || e) }))
            } finally {
                if (reqId === loadDataReqIdRef.current) setLoading(false)
            }
        },
        [adapter, page, pageSize, activeWhere, sortCol, sortOrder, message, t]
    )

    const handleFilterChange = useCallback(
        (col: string, filter: ColumnFilterState | null) => {
            const next = { ...filters }
            if (filter) next[col] = filter
            else delete next[col]
            const newWhere = adapter.buildWhereClause(next)
            setFilters(next)
            setPage(1)
            void loadData(1, pageSize, newWhere)
        },
        [filters, adapter, pageSize, loadData]
    )

    const handleClearAllFilters = useCallback(() => {
        setFilters({})
        setPage(1)
        void loadData(1, pageSize, '')
    }, [pageSize, loadData])

    const handleHeaderSort = useCallback(
        (colName: string) => {
            let nextSortCol = colName
            let nextSortOrder: 'ASC' | 'DESC' = 'ASC'
            if (sortCol === colName) {
                if (sortOrder === 'ASC') nextSortOrder = 'DESC'
                else {
                    nextSortCol = ''
                    nextSortOrder = 'ASC'
                }
            }
            setSortCol(nextSortCol)
            setSortOrder(nextSortOrder)
            setPage(1)
            void loadData(1, pageSize, activeWhere, nextSortCol, nextSortOrder)
        },
        [sortCol, sortOrder, pageSize, activeWhere, loadData]
    )

    const handleCommitCell = useCallback(
        (rowIdx: number, col: string, val: any, isNull: boolean) => {
            setEditingCell(null)
            const origVal = rows[rowIdx]?.[col]
            const newVal = isNull ? null : val
            if (isSameCellValue(origVal, newVal)) {
                setRowDrafts((prev) => {
                    const next = { ...prev }
                    if (next[rowIdx]) {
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
        async (customDrafts?: Record<number, Record<string, any>>, customNewRows?: Record<string, any>[]) => {
            const targetDrafts = customDrafts !== undefined ? customDrafts : rowDrafts
            const targetNewRows = customNewRows !== undefined ? customNewRows : newRows
            const hasDrafts = Object.keys(targetDrafts).length > 0
            const hasNew = targetNewRows.length > 0
            if (!hasDrafts && !hasNew) return
            if (pkList.length === 0 && hasDrafts) {
                message.error(t('db:dataTab.noPkForUpdate'))
                return
            }
            setSaving(true)
            try {
                if (hasDrafts) await adapter.updateRows(targetDrafts, rows, pkList)
                if (hasNew) await adapter.insertRows(targetNewRows)
                setRowDrafts({})
                setNewRows([])
                setEditingCell(null)
                setEditingNewCell(null)
                message.success(t('db:dataTab.saveSuccess'))
                void loadData(page, pageSize, activeWhere)
            } catch (e: any) {
                message.error(t('db:dataTab.saveFail', { msg: e.message || e }))
            } finally {
                setSaving(false)
            }
        },
        [rowDrafts, newRows, pkList, adapter, rows, page, pageSize, activeWhere, loadData, message, t]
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
        setRowDrafts({})
        setNewRows([])
        setEditingCell(null)
        setEditingNewCell(null)
    }, [])

    const handleDeleteRow = useCallback(
        async (rowIdx: number) => {
            if (pkList.length === 0) {
                message.error(t('db:dataTab.noPkForDelete'))
                return
            }
            try {
                await adapter.deleteRow(rows[rowIdx], pkList)
                message.success(t('db:dataTab.deleteRowSuccess'))
                void loadData(page, pageSize, activeWhere)
            } catch (e: any) {
                message.error(t('db:dataTab.deleteRowFail', { msg: e.message || e }))
            }
        },
        [pkList, adapter, rows, page, pageSize, activeWhere, loadData, message, t]
    )

    // F-04: Initialize new row as {} so untouched columns stay undefined (preserving AUTO_INCREMENT/SERIAL/DEFAULT)
    const handleAddNewRow = useCallback(() => {
        setNewRows((prev) => [...prev, {}])
    }, [])

    const handleExport = useCallback(
        async (mode: 'csv' | 'json') => {
            if (!adapter.exportToFile) {
                message.info(t('db:dataTab.unsupportedExport'))
                return
            }
            try {
                const savedPath = await adapter.exportToFile(mode, 0)
                if (savedPath) message.success(t('db:dataTab.exportSuccess', { path: savedPath }))
            } catch (e: any) {
                message.error(t('db:dataTab.exportFail', { msg: e.message || e }))
            }
        },
        [adapter, message, t]
    )

    const resetQueryState = useCallback(() => {
        setFilters({})
        setSortCol('')
        setSortOrder('ASC')
        setPage(1)
    }, [])

    return {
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
