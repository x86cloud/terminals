import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, ArrowUp, ArrowDown } from 'lucide-react'
import { Checkbox } from './Checkbox'
import { Pagination } from './Pagination'
import { Empty, Spin } from './Display'
import s from './DataTable.module.less'

export interface DataTableColumn<T = any> {
    key?: string
    title: React.ReactNode
    dataIndex?: keyof T & string
    width?: number | string
    align?: 'left' | 'center' | 'right'
    ellipsis?: boolean
    sorter?: (a: T, b: T) => number
    defaultSortOrder?: 'ascend' | 'descend'
    render?: (value: any, record: T, index: number) => React.ReactNode
}

export interface DataTablePagination {
    current?: number
    pageSize?: number
    total?: number
    showSizeChanger?: boolean
    pageSizeOptions?: Array<number | string>
    showTotal?: (total: number) => React.ReactNode
    onChange?: (page: number, pageSize: number) => void
}

export interface DataTableProps<T = any> {
    columns: Array<DataTableColumn<T>>
    dataSource: T[]
    rowKey: keyof T | ((record: T) => React.Key)
    loading?: boolean
    size?: 'sm' | 'md'
    emptyText?: React.ReactNode
    pagination?: false | DataTablePagination
    scroll?: {
        x?: number | string | 'max-content'
        y?: number | string | 'flex'
    }
    rowSelection?: {
        selectedRowKeys: React.Key[]
        onChange: (selectedRowKeys: React.Key[], selectedRows: T[]) => void
        getCheckboxProps?: (record: T) => { disabled?: boolean }
    }
    expandable?: {
        expandedRowKeys?: React.Key[]
        onExpand?: (expanded: boolean, record: T) => void
        expandedRowRender: (record: T) => React.ReactNode
        rowExpandable?: (record: T) => boolean
    }
    onRow?: (record: T, index: number) => React.HTMLAttributes<HTMLTableRowElement>
    className?: string
    style?: React.CSSProperties
}

interface RowProps<T> {
    record: T
    rowKeyVal: React.Key
    rIdx: number
    columns: Array<DataTableColumn<T>>
    isSelected: boolean
    hasSelection: boolean
    cbDisabled?: boolean
    hasExpandable: boolean
    canExpand: boolean
    isExpanded: boolean
    colCount: number
    rowProps?: React.HTMLAttributes<HTMLTableRowElement>
    onToggleRow: (record: T, key: React.Key, checked: boolean) => void
    onToggleExpand: (record: T, key: React.Key, nextExpanded: boolean) => void
    expandedRowRender?: (record: T) => React.ReactNode
}

const DataTableRow = memo(function DataTableRow<T extends Record<string, any>>({
    record,
    rowKeyVal,
    rIdx,
    columns,
    isSelected,
    hasSelection,
    cbDisabled,
    hasExpandable,
    canExpand,
    isExpanded,
    colCount,
    rowProps,
    onToggleRow,
    onToggleExpand,
    expandedRowRender,
}: RowProps<T>) {
    return (
        <>
            <tr
                {...rowProps}
                className={`${s.tr} ${isSelected ? s.selected : ''} ${rowProps?.className || ''}`}
            >
                {hasExpandable && (
                    <td className={s.td} style={{ width: 34, textAlign: 'center' }}>
                        {canExpand && (
                            <button
                                type="button"
                                className={s.expandBtn}
                                onClick={(e) => {
                                    e.stopPropagation()
                                    onToggleExpand(record, rowKeyVal, !isExpanded)
                                }}
                            >
                                <ChevronRight
                                    size={13}
                                    className={`${s.expandIcon} ${isExpanded ? s.open : ''}`}
                                />
                            </button>
                        )}
                    </td>
                )}
                {hasSelection && (
                    <td
                        className={s.td}
                        style={{ width: 36, textAlign: 'center' }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <Checkbox
                            checked={isSelected}
                            disabled={cbDisabled}
                            onCheckedChange={(c) => onToggleRow(record, rowKeyVal, c)}
                        />
                    </td>
                )}
                {columns.map((col, ci) => {
                    const colKey = col.key || col.dataIndex || String(ci)
                    const raw = col.dataIndex ? record[col.dataIndex] : undefined
                    const cell = col.render ? col.render(raw, record, rIdx) : raw
                    return (
                        <td
                            key={colKey}
                            className={`${s.td} ${col.ellipsis ? s.ellipsis : ''}`}
                            style={{ textAlign: col.align || 'left' }}
                        >
                            {cell}
                        </td>
                    )
                })}
            </tr>
            {hasExpandable && expandedRowRender && (
                <ExpandableRowBody
                    expanded={isExpanded}
                    colCount={colCount}
                    renderContent={() => expandedRowRender(record)}
                />
            )}
        </>
    )
}) as <T extends Record<string, any>>(props: RowProps<T>) => React.ReactElement

function ExpandableRowBody({
    expanded,
    colCount,
    renderContent,
}: {
    expanded: boolean
    colCount: number
    renderContent: () => React.ReactNode
}) {
    const [mounted, setMounted] = useState(expanded)
    const [openClass, setOpenClass] = useState(expanded)

    useEffect(() => {
        if (expanded) {
            setMounted(true)
            let raf2 = 0
            const raf1 = requestAnimationFrame(() => {
                raf2 = requestAnimationFrame(() => {
                    setOpenClass(true)
                })
            })
            return () => {
                cancelAnimationFrame(raf1)
                cancelAnimationFrame(raf2)
            }
        }
        setOpenClass(false)
        const timer = window.setTimeout(() => {
            setMounted(false)
        }, 230)
        return () => window.clearTimeout(timer)
    }, [expanded])

    if (!mounted) return null

    return (
        <tr className={`${s.expandRow} ${openClass ? s.expanded : ''}`}>
            <td colSpan={colCount}>
                <div className={`${s.expandCollapse} ${openClass ? s.open : ''}`}>
                    <div className={s.expandCollapseInner}>
                        <div className={s.expandContent}>{renderContent()}</div>
                    </div>
                </div>
            </td>
        </tr>
    )
}

export function DataTable<T extends Record<string, any> = any>({
    columns,
    dataSource,
    rowKey,
    loading = false,
    size = 'sm',
    emptyText,
    pagination,
    scroll,
    rowSelection,
    expandable,
    onRow,
    className,
    style,
}: DataTableProps<T>) {
    const getRowKey = useCallback(
        (record: T): React.Key =>
            typeof rowKey === 'function' ? rowKey(record) : (record[rowKey] as React.Key),
        [rowKey],
    )

    const initialSort = useMemo(() => {
        const col = columns.find((c) => c.defaultSortOrder)
        if (!col) return null
        return {
            key: col.key || col.dataIndex || '',
            order: col.defaultSortOrder!,
        }
    }, [])
    const [sortState, setSortState] = useState<{ key: string; order: 'ascend' | 'descend' } | null>(initialSort)

    const columnsRef = useRef(columns)
    columnsRef.current = columns

    const [innerPage, setInnerPage] = useState(1)
    const [innerPageSize, setInnerPageSize] = useState((pagination && pagination.pageSize) || 20)

    const [innerExpanded, setInnerExpanded] = useState<React.Key[]>([])
    const expandedKeys = expandable?.expandedRowKeys ?? innerExpanded
    const expandedSet = useMemo(() => new Set(expandedKeys), [expandedKeys])

    const sortedData = useMemo(() => {
        if (!sortState) return dataSource
        const col = columnsRef.current.find((c) => (c.key || c.dataIndex) === sortState.key)
        if (!col?.sorter) return dataSource
        const copy = [...dataSource]
        copy.sort((a, b) => {
            const cmp = col.sorter!(a, b)
            return sortState.order === 'ascend' ? cmp : -cmp
        })
        return copy
    }, [dataSource, sortState])

    const currentPage = pagination && pagination.current !== undefined ? pagination.current : innerPage
    const currentPageSize = pagination && pagination.pageSize !== undefined ? pagination.pageSize : innerPageSize
    const total = pagination && pagination.total !== undefined ? pagination.total : sortedData.length

    const pagedData = useMemo(() => {
        if (pagination === false || !pagination) return sortedData
        if (pagination.total !== undefined && pagination.total > sortedData.length) {
            return sortedData
        }
        const start = (currentPage - 1) * currentPageSize
        return sortedData.slice(start, start + currentPageSize)
    }, [sortedData, pagination, currentPage, currentPageSize])

    const rowMap = useMemo(() => {
        const m = new Map<React.Key, T>()
        for (const r of dataSource) {
            m.set(getRowKey(r), r)
        }
        return m
    }, [dataSource, getRowKey])

    const selectedSet = useMemo(
        () => new Set(rowSelection?.selectedRowKeys || []),
        [rowSelection?.selectedRowKeys],
    )

    const toggleSort = (col: DataTableColumn<T>) => {
        if (!col.sorter) return
        const key = col.key || col.dataIndex || ''
        setSortState((prev) => {
            if (!prev || prev.key !== key) return { key, order: 'descend' }
            if (prev.order === 'descend') return { key, order: 'ascend' }
            return null
        })
    }

    const isFlexY = scroll?.y === 'flex'
    const fixedLayout = !scroll?.x

    const selectableKeys = useMemo(() => {
        if (!rowSelection) return []
        return pagedData
            .filter((r) => !rowSelection.getCheckboxProps?.(r)?.disabled)
            .map(getRowKey)
    }, [pagedData, rowSelection, getRowKey])

    const allChecked =
        selectableKeys.length > 0 && selectableKeys.every((k) => selectedSet.has(k))
    const someChecked =
        !allChecked && selectableKeys.some((k) => selectedSet.has(k))

    const rowSelectionRef = useRef(rowSelection)
    rowSelectionRef.current = rowSelection

    const toggleAll = useCallback(
        (checked: boolean) => {
            const rs = rowSelectionRef.current
            if (!rs) return
            const nextKeys = checked
                ? Array.from(new Set([...rs.selectedRowKeys, ...selectableKeys]))
                : rs.selectedRowKeys.filter((k) => !selectableKeys.includes(k))
            const nextRows = nextKeys.map((k) => rowMap.get(k)).filter(Boolean) as T[]
            rs.onChange(nextKeys, nextRows)
        },
        [selectableKeys, rowMap],
    )

    const toggleRow = useCallback(
        (_record: T, key: React.Key, checked: boolean) => {
            const rs = rowSelectionRef.current
            if (!rs) return
            const nextKeys = checked
                ? [...rs.selectedRowKeys, key]
                : rs.selectedRowKeys.filter((k) => k !== key)
            const nextRows = nextKeys.map((k) => rowMap.get(k)).filter(Boolean) as T[]
            rs.onChange(nextKeys, nextRows)
        },
        [rowMap],
    )

    const expandableRef = useRef(expandable)
    expandableRef.current = expandable

    const toggleExpand = useCallback((record: T, key: React.Key, nextExpanded: boolean) => {
        const exp = expandableRef.current
        if (!exp) return
        if (exp.expandedRowKeys === undefined) {
            setInnerExpanded((prev) =>
                nextExpanded ? [...prev, key] : prev.filter((k) => k !== key),
            )
        }
        exp.onExpand?.(nextExpanded, record)
    }, [])

    const colCount = columns.length + (rowSelection ? 1 : 0) + (expandable ? 1 : 0)

    return (
        <div
            className={`${s.root} ${isFlexY ? s.flexHeight : ''} ${size === 'sm' ? s.sm : ''} ${className || ''}`}
            style={style}
        >
            <div className={s.tableBox}>
                <Spin spinning={loading} className={s.spinBox}>
                    <div
                        className={s.scroller}
                        style={
                            !isFlexY && scroll?.y !== undefined
                                ? { maxHeight: typeof scroll.y === 'number' ? `${scroll.y}px` : scroll.y }
                                : undefined
                        }
                    >
                        <table
                            className={`${s.table} ${fixedLayout ? s.fixedLayout : ''}`}
                            style={
                                scroll?.x === 'max-content'
                                    ? { minWidth: '100%', width: 'max-content' }
                                    : scroll?.x
                                      ? { minWidth: typeof scroll.x === 'number' ? `${scroll.x}px` : scroll.x }
                                      : undefined
                            }
                        >
                            <thead>
                                <tr>
                                    {expandable && <th className={s.th} style={{ width: 34 }} />}
                                    {rowSelection && (
                                        <th className={s.th} style={{ width: 36, textAlign: 'center' }}>
                                            <Checkbox
                                                checked={allChecked}
                                                indeterminate={someChecked}
                                                onCheckedChange={toggleAll}
                                            />
                                        </th>
                                    )}
                                    {columns.map((col, ci) => {
                                        const colKey = col.key || col.dataIndex || String(ci)
                                        const isSorted = sortState?.key === colKey
                                        return (
                                            <th
                                                key={colKey}
                                                className={`${s.th} ${col.sorter ? s.sortable : ''}`}
                                                style={{
                                                    width: col.width,
                                                    textAlign: col.align || 'left',
                                                }}
                                                onClick={() => toggleSort(col)}
                                            >
                                                <span className={s.thInner}>
                                                    <span>{col.title}</span>
                                                    {col.sorter && (
                                                        <span className={s.sortIcons}>
                                                            {isSorted && sortState.order === 'ascend' ? (
                                                                <ArrowUp size={11} className={s.active} />
                                                            ) : isSorted && sortState.order === 'descend' ? (
                                                                <ArrowDown size={11} className={s.active} />
                                                            ) : (
                                                                <ArrowDown size={11} style={{ opacity: 0.35 }} />
                                                            )}
                                                        </span>
                                                    )}
                                                </span>
                                            </th>
                                        )
                                    })}
                                </tr>
                            </thead>
                            <tbody>
                                {pagedData.length === 0 ? (
                                    <tr>
                                        <td colSpan={colCount}>
                                            <Empty description={emptyText || '暂无数据'} />
                                        </td>
                                    </tr>
                                ) : (
                                    pagedData.map((record, rIdx) => {
                                        const key = getRowKey(record)
                                        const canExpand = expandable
                                            ? expandable.rowExpandable
                                                ? expandable.rowExpandable(record)
                                                : true
                                            : false
                                        return (
                                            <DataTableRow
                                                key={String(key)}
                                                record={record}
                                                rowKeyVal={key}
                                                rIdx={rIdx}
                                                columns={columns}
                                                isSelected={selectedSet.has(key)}
                                                hasSelection={!!rowSelection}
                                                cbDisabled={rowSelection?.getCheckboxProps?.(record)?.disabled}
                                                hasExpandable={!!expandable}
                                                canExpand={canExpand}
                                                isExpanded={expandedSet.has(key)}
                                                colCount={colCount}
                                                rowProps={onRow?.(record, rIdx)}
                                                onToggleRow={toggleRow}
                                                onToggleExpand={toggleExpand}
                                                expandedRowRender={expandable?.expandedRowRender}
                                            />
                                        )
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </Spin>
            </div>
            {pagination && total > 0 && (
                <div className={s.paginationWrap}>
                    <Pagination
                        current={currentPage}
                        pageSize={currentPageSize}
                        total={total}
                        showSizeChanger={pagination.showSizeChanger}
                        pageSizeOptions={pagination.pageSizeOptions?.map(Number)}
                        showTotal={pagination.showTotal}
                        onChange={(p, ps) => {
                            if (pagination.current === undefined) setInnerPage(p)
                            if (pagination.pageSize === undefined) setInnerPageSize(ps)
                            pagination.onChange?.(p, ps)
                        }}
                    />
                </div>
            )}
        </div>
    )
}
