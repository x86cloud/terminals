import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Segmented, Button, Tooltip, App, Space, Tag, Dropdown, MenuProps } from 'antd'
import { RotateCw, Plus, Save, Download, Filter, X, Loader2, Table as TableIcon } from 'lucide-react'
import { OP_LABELS } from '@/components/ColumnFilterPopover'
import { DbAdapter, DbTableStructure, DbConstraintMeta } from '../types'
import { useDbTableData } from './useDbTableData'
import { useDbStructureEditor } from './useDbStructureEditor'
import DbDataGridView from './DbDataGridView'
import DbStructureView from './DbStructureView'
import { DbIndexesView, DbConstraintsView, DbDdlView } from './DbMetaViews'
import s from './DbDataTab.module.less'

export interface DbDataTabProps {
    adapter: DbAdapter
    active?: boolean
    onClose?: () => void
}

export default function DbDataTab({ adapter, active = true, onClose }: DbDataTabProps) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()
    const { serverId, dbName, schema, tableName } = adapter

    const [viewMode, setViewMode] = useState<'data' | 'struct' | 'index' | 'constraints' | 'ddl'>('data')
    const [structure, setStructure] = useState<DbTableStructure | null>(null)
    const [ddlText, setDdlText] = useState('')
    const [createIndexOpen, setCreateIndexOpen] = useState(false)
    const [createConstraintOpen, setCreateConstraintOpen] = useState(false)

    const loadStructReqIdRef = useRef(0)
    const loadDdlReqIdRef = useRef(0)

    const pkList = useMemo(() => (structure ? structure.columns.filter((c) => c.isPrimaryKey).map((c) => c.name) : []), [structure])
    const fkList = useMemo(() => (structure ? structure.columns.filter((c) => c.isForeignKey).map((c) => c.name) : []), [structure])

    const loadStructure = useCallback(async () => {
        const reqId = ++loadStructReqIdRef.current
        try {
            const data = await adapter.loadStructure()
            if (reqId !== loadStructReqIdRef.current) return
            setStructure(data)
        } catch (e: any) {
            if (reqId !== loadStructReqIdRef.current) return
            console.error('加载结构失败:', e)
            message.error(t('db:dataTab.queryFail', { msg: e.message || e, defaultValue: '加载表结构失败: ' + (e.message || e) }))
        }
    }, [adapter, message, t])

    const loadDDL = useCallback(async () => {
        const reqId = ++loadDdlReqIdRef.current
        try {
            const ddl = await adapter.loadDDL()
            if (reqId !== loadDdlReqIdRef.current) return
            setDdlText(ddl || '')
        } catch (e: any) {
            if (reqId !== loadDdlReqIdRef.current) return
            setDdlText(t('db:dataTab.ddl.fetchFail', { msg: e.message || e, defaultValue: '-- 获取 DDL 失败: ' + (e.message || e) }))
        }
    }, [adapter, t])

    const tableData = useDbTableData({ adapter, pkList, loadStructure, loadDDL })
    const structEditor = useDbStructureEditor({
        adapter,
        structure,
        viewMode,
        page: tableData.page,
        pageSize: tableData.pageSize,
        activeWhere: tableData.activeWhere,
        loadStructure,
        loadDDL,
        loadData: tableData.loadData,
    })

    useEffect(() => {
        tableData.setColWidths({})
    }, [tableName, tableData.columns.join(',')])

    useEffect(() => {
        tableData.resetQueryState()
        setDdlText('')
        void loadStructure()
        void tableData.loadData(1, tableData.pageSize, '')
    }, [serverId, dbName, schema, tableName])

    useEffect(() => {
        if (viewMode === 'ddl' && !ddlText) {
            void loadDDL()
        }
    }, [viewMode, ddlText, loadDDL])

    const handleDropIndex = useCallback(
        async (indexName: string) => {
            if (!adapter.dropIndex) {
                message.error(t('db:dataTab.indexes.unsupportedDeleteIndex'))
                return
            }
            try {
                await adapter.dropIndex(indexName)
                message.success(t('db:dataTab.indexes.deleteIndexSuccess', { name: indexName }))
                await Promise.all([loadStructure(), loadDDL()])
            } catch (e: any) {
                message.error(t('db:dataTab.indexes.deleteIndexFail', { msg: e.message || e }))
            }
        },
        [adapter, loadStructure, loadDDL, message, t]
    )

    const handleDropConstraint = useCallback(
        async (c: DbConstraintMeta) => {
            if (!adapter.dropConstraint) {
                message.error(t('db:dataTab.constraints.unsupportedDeleteConstraint'))
                return
            }
            try {
                await adapter.dropConstraint(c)
                message.success(t('db:dataTab.constraints.deleteConstraintSuccess', { name: c.name }))
                await Promise.all([loadStructure(), loadDDL()])
            } catch (e: any) {
                message.error(t('db:dataTab.constraints.deleteConstraintFail', { msg: e.message || e }))
            }
        },
        [adapter, loadStructure, loadDDL, message, t]
    )

    // R-01: Scoped to wrapper div + active flag instead of global window listener
    const handleWrapperKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLDivElement>) => {
            if (!active || viewMode !== 'data') return
            if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
                const el = document.activeElement as HTMLElement | null
                const isInlineEditor =
                    el?.getAttribute('data-cell-editor') === 'true' ||
                    (el?.tagName === 'INPUT' && typeof el.className === 'string' && el.className.includes('cellInput'))
                if (isInlineEditor) return
                e.preventDefault()
                e.stopPropagation()
                if (tableData.saving || tableData.loading) return
                if (tableData.dirtyCount > 0) {
                    void tableData.handleSaveAll()
                }
            }
        },
        [active, viewMode, tableData]
    )

    const structColNames = useMemo(
        () => structure?.columns.map((c) => c.name) || tableData.columns,
        [structure, tableData.columns]
    )

    const exportMenuItems: MenuProps['items'] = [
        { key: 'csv', label: t('db:dataTab.exportCsv'), onClick: () => tableData.handleExport('csv') },
        { key: 'json', label: t('db:dataTab.exportJson'), onClick: () => tableData.handleExport('json') },
    ]

    const refreshMeta = useCallback(async () => {
        await Promise.all([loadStructure(), loadDDL()])
    }, [loadStructure, loadDDL])

    return (
        <div className={s.dataWrap} tabIndex={-1} onKeyDown={handleWrapperKeyDown}>
            <div className={s.tableHead}>
                <div className={s.tableNameWrap}>
                    <TableIcon size={15} style={{ color: '#52c41a', flexShrink: 0 }} />
                    {schema && <span className={s.schemaTag}>{schema}</span>}
                    <span className={s.tableName} title={tableName}>{tableName}</span>
                </div>

                <Segmented
                    size="small"
                    className={s.segmented}
                    value={viewMode}
                    onChange={(v) => setViewMode(v as any)}
                    options={[
                        { label: t('db:tabs.data'), value: 'data' },
                        { label: t('db:tabs.struct'), value: 'struct' },
                        { label: t('db:tabs.index'), value: 'index' },
                        { label: t('db:tabs.constraints'), value: 'constraints' },
                        { label: t('db:tabs.ddl'), value: 'ddl' },
                    ]}
                />

                <span className={s.countBadge}>
                    {viewMode === 'data' ? (
                        <>
                            {tableData.countingRows && <Loader2 size={11} className={s.spinning} style={{ color: 'var(--accent)' }} />}
                            <span>
                                {t('db:dataTab.rowCount', { count: tableData.rows.length })}
                                {tableData.newRows.length ? ' ' + t('db:dataTab.newRows', { count: tableData.newRows.length }) : ''}
                                {tableData.dirtyCount > 0 ? ' ' + t('db:dataTab.dirtyRows', { count: tableData.dirtyCount }) : ''}
                            </span>
                        </>
                    ) : viewMode === 'struct' ? (
                        <>
                            <span>{t('db:dataTab.colCount', { count: structEditor.structCols.length })}</span>
                            {structEditor.structDirtyState.isDirty && (
                                <span style={{ color: '#fa8c16', marginLeft: 4 }}>
                                    {t('db:dataTab.dirtyRows', { count: structEditor.structDirtyState.totalDirty })}
                                </span>
                            )}
                        </>
                    ) : viewMode === 'index' ? (
                        t('db:dataTab.indexCount', { count: structure?.indexes?.length ?? 0 })
                    ) : viewMode === 'constraints' ? (
                        t('db:dataTab.constraintCount', { count: structure?.constraints?.length ?? 0 })
                    ) : (
                        'SQL'
                    )}
                </span>

                {viewMode === 'data' && tableData.activeFilterEntries.length > 0 && (
                    <div className={s.activeFiltersWrap}>
                        <Filter size={12} className={s.activeFilterIcon} />
                        <span className={s.activeFilterLabel}>{t('db:dataTab.filtered')}</span>
                        <div className={s.activeFilterTags}>
                            {tableData.activeFilterEntries.map(([col, f]) => (
                                <Tag key={col} closable className={s.filterTag} onClose={() => tableData.handleFilterChange(col, null)}>
                                    <span className={s.filterTagCol}>{col}</span>
                                    <span className={s.filterTagOp}>{OP_LABELS[f.op]}</span>
                                    {f.op !== 'is_null' && f.op !== 'is_not_null' && <span className={s.filterTagVal}>'{f.value}'</span>}
                                </Tag>
                            ))}
                        </div>
                        <Button size="small" type="link" className={s.clearAllBtn} onClick={tableData.handleClearAllFilters}>
                            {t('db:dataTab.clearAll')}
                        </Button>
                    </div>
                )}

                <div className={s.crudActions}>
                    {viewMode === 'struct' && (
                        <Space size={6}>
                            <Button size="small" icon={<Plus size={13} />} onClick={structEditor.handleAddStructCol}>
                                {t('db:dataTab.addColumn')}
                            </Button>
                            <Tooltip title={t('db:dataTab.saveStructTooltip')}>
                                <Button
                                    size="small"
                                    type={structEditor.structDirtyState.isDirty ? 'primary' : 'default'}
                                    icon={<Save size={13} />}
                                    disabled={!structEditor.structDirtyState.isDirty}
                                    onClick={structEditor.handleSaveStructChanges}
                                >
                                    {t('db:dataTab.saveChanges')} {structEditor.structDirtyState.totalDirty > 0 ? `(${structEditor.structDirtyState.totalDirty})` : ''}
                                </Button>
                            </Tooltip>
                            {structEditor.structDirtyState.isDirty && (
                                <Button size="small" onClick={structEditor.handleDiscardStructChanges}>
                                    {t('db:dataTab.discard')}
                                </Button>
                            )}
                        </Space>
                    )}

                    {viewMode === 'index' && (
                        <Button size="small" icon={<Plus size={13} />} onClick={() => setCreateIndexOpen(true)}>
                            {t('db:dataTab.addIndex')}
                        </Button>
                    )}

                    {viewMode === 'constraints' && (
                        <Button size="small" icon={<Plus size={13} />} onClick={() => setCreateConstraintOpen(true)}>
                            {t('db:dataTab.addConstraint')}
                        </Button>
                    )}

                    {viewMode === 'data' && (
                        <Space size={6}>
                            <Button size="small" icon={<Plus size={13} />} disabled={tableData.loading || tableData.saving} onClick={tableData.handleAddNewRow}>
                                {t('db:dataTab.addRow')}
                            </Button>
                            <Tooltip title={t('db:dataTab.saveTooltip')}>
                                <Button
                                    size="small"
                                    type={tableData.dirtyCount > 0 ? 'primary' : 'default'}
                                    icon={<Save size={13} />}
                                    disabled={tableData.dirtyCount === 0 || tableData.saving}
                                    loading={tableData.saving}
                                    onClick={() => tableData.handleSaveAll()}
                                >
                                    {t('db:dataTab.saveChanges')} {tableData.dirtyCount > 0 ? `(${tableData.dirtyCount})` : ''}
                                </Button>
                            </Tooltip>
                            {tableData.dirtyCount > 0 && (
                                <Button size="small" onClick={tableData.handleDiscardAll} disabled={tableData.saving}>
                                    {t('db:dataTab.discard')}
                                </Button>
                            )}
                            {adapter.exportToFile && (
                                <Dropdown menu={{ items: exportMenuItems }}>
                                    <Button size="small" icon={<Download size={13} />}>{t('db:dataTab.export')}</Button>
                                </Dropdown>
                            )}
                        </Space>
                    )}

                    <Tooltip title={t('db:dataTab.refresh')}>
                        <Button
                            size="small"
                            icon={<RotateCw size={13} />}
                            loading={tableData.loading}
                            onClick={() => {
                                if (viewMode === 'data') void tableData.loadData(tableData.page, tableData.pageSize, tableData.activeWhere)
                                else if (viewMode === 'struct' || viewMode === 'index' || viewMode === 'constraints') void loadStructure()
                                else void loadDDL()
                            }}
                        />
                    </Tooltip>

                    {onClose && (
                        <Tooltip title={t('db:dataTab.closeTable')}>
                            <Button size="small" type="text" icon={<X size={13} />} onClick={onClose} />
                        </Tooltip>
                    )}
                </div>
            </div>

            {viewMode === 'data' && (
                <DbDataGridView
                    adapter={adapter}
                    tableName={tableName}
                    loading={tableData.loading}
                    countingRows={tableData.countingRows}
                    rows={tableData.rows}
                    newRows={tableData.newRows}
                    setNewRows={tableData.setNewRows}
                    columns={tableData.columns}
                    pkList={pkList}
                    fkList={fkList}
                    totalRows={tableData.totalRows}
                    page={tableData.page}
                    pageSize={tableData.pageSize}
                    activeWhere={tableData.activeWhere}
                    filters={tableData.filters}
                    sortCol={tableData.sortCol}
                    sortOrder={tableData.sortOrder}
                    colWidths={tableData.colWidths}
                    rowDrafts={tableData.rowDrafts}
                    editingCell={tableData.editingCell}
                    setEditingCell={tableData.setEditingCell}
                    editingNewCell={tableData.editingNewCell}
                    setEditingNewCell={tableData.setEditingNewCell}
                    onColResize={tableData.handleColResize}
                    onHeaderSort={tableData.handleHeaderSort}
                    onFilterChange={tableData.handleFilterChange}
                    onCommitCell={tableData.handleCommitCell}
                    onSaveCellInline={tableData.handleSaveCellInline}
                    onCommitNewCell={tableData.handleCommitNewCell}
                    onSaveNewCellInline={tableData.handleSaveNewCellInline}
                    onDeleteRow={tableData.handleDeleteRow}
                    onPageChange={(p, size) => {
                        if (size !== tableData.pageSize) {
                            tableData.setPageSize(size)
                            tableData.setPage(1)
                            void tableData.loadData(1, size, tableData.activeWhere)
                        } else {
                            tableData.setPage(p)
                            void tableData.loadData(p, tableData.pageSize, tableData.activeWhere)
                        }
                    }}
                />
            )}

            {viewMode === 'struct' && (
                <DbStructureView
                    dialect={adapter.dialect}
                    tableName={tableName}
                    structCols={structEditor.structCols}
                    allTypeOptions={structEditor.allTypeOptions}
                    structDirtyState={structEditor.structDirtyState}
                    alterModalOpen={structEditor.alterModalOpen}
                    alterPlan={structEditor.alterPlan}
                    alterLoading={structEditor.alterLoading}
                    onColChange={structEditor.handleStructColChange}
                    onBaseTypeChange={structEditor.handleBaseTypeChange}
                    onLengthChange={structEditor.handleLengthChange}
                    onDropCol={structEditor.handleDropStructCol}
                    onExecuteAlter={structEditor.handleExecuteAlterTable}
                    onCancelAlter={() => structEditor.setAlterModalOpen(false)}
                />
            )}

            {viewMode === 'index' && (
                <DbIndexesView
                    structure={structure}
                    adapter={adapter}
                    tableName={tableName}
                    schema={schema}
                    columns={structColNames}
                    createIndexOpen={createIndexOpen}
                    onCloseCreateIndex={() => setCreateIndexOpen(false)}
                    onDropIndex={handleDropIndex}
                    onSuccessRefresh={async () => {
                        setCreateIndexOpen(false)
                        await refreshMeta()
                    }}
                />
            )}

            {viewMode === 'constraints' && (
                <DbConstraintsView
                    structure={structure}
                    adapter={adapter}
                    tableName={tableName}
                    schema={schema}
                    columns={structColNames}
                    createConstraintOpen={createConstraintOpen}
                    onCloseCreateConstraint={() => setCreateConstraintOpen(false)}
                    onDropConstraint={handleDropConstraint}
                    onSuccessRefresh={async () => {
                        setCreateConstraintOpen(false)
                        await refreshMeta()
                    }}
                />
            )}

            {viewMode === 'ddl' && <DbDdlView ddlText={ddlText} />}
        </div>
    )
}
