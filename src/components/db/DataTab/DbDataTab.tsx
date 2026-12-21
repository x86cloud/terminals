import { DraftGuard } from './drafts'
import { DbNotice } from '../Workspace'
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Segmented, Button, Tooltip, Inline, Tag, Dropdown, type DropdownItem, toast } from '@/components/ui'
import { RotateCw, Plus, Save, Download, Filter, Loader2 } from 'lucide-react'
import { OP_LABELS } from '@/components/ColumnFilterPopover'
import { DbAdapter, DbTableStructure, DbConstraintMeta } from '../types'
import { useDbTableData } from './useDbTableData'
import { useDbStructureEditor } from './useDbStructureEditor'
import DbDataGridView from './DbDataGridView'
import DbStructureView from './DbStructureView'
import { DbIndexesView, DbConstraintsView, DbDdlView } from './DbMetaViews'
import s from './DbDataTab.module.less'

export interface DbDataTabProps {
    scope: string
    tabKey: string
    adapter: DbAdapter
    active?: boolean
    refreshToken?: number
    onClose?: () => void
}

export default function DbDataTab({ adapter, scope, tabKey, active = true, refreshToken = 0 }: DbDataTabProps) {
    const { t } = useTranslation(['db', 'common'])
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
            toast.error(t('db:dataTab.queryFail', { msg: e.message || e, defaultValue: '加载表结构失败: ' + (e.message || e) }))
        }
    }, [adapter, t])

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

    const tableData = useDbTableData({ scope, tabKey, adapter, pkList, loadStructure, loadDDL })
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
        if (refreshToken > 0) {
            void tableData.loadData(tableData.page, tableData.pageSize, tableData.activeWhere)
        }
    }, [refreshToken])

    useEffect(() => {
        if (viewMode === 'ddl' && !ddlText) {
            void loadDDL()
        }
    }, [viewMode, ddlText, loadDDL])

    const handleDropIndex = useCallback(
        async (indexName: string) => {
            if (!adapter.dropIndex) {
                toast.error(t('db:dataTab.indexes.unsupportedDeleteIndex'))
                return
            }
            try {
                await adapter.dropIndex(indexName)
                toast.success(t('db:dataTab.indexes.deleteIndexSuccess', { name: indexName }))
                await Promise.all([loadStructure(), loadDDL()])
            } catch (e: any) {
                toast.error(t('db:dataTab.indexes.deleteIndexFail', { msg: e.message || e }))
            }
        },
        [adapter, loadStructure, loadDDL, t]
    )

    const handleDropConstraint = useCallback(
        async (c: DbConstraintMeta) => {
            if (!adapter.dropConstraint) {
                toast.error(t('db:dataTab.constraints.unsupportedDeleteConstraint'))
                return
            }
            try {
                await adapter.dropConstraint(c)
                toast.success(t('db:dataTab.constraints.deleteConstraintSuccess', { name: c.name }))
                await Promise.all([loadStructure(), loadDDL()])
            } catch (e: any) {
                toast.error(t('db:dataTab.constraints.deleteConstraintFail', { msg: e.message || e }))
            }
        },
        [adapter, loadStructure, loadDDL, t]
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

    const exportMenuItems: DropdownItem[] = [
        { key: 'csv', label: t('db:dataTab.exportCsv'), onClick: () => tableData.handleExport('csv') },
        { key: 'json', label: t('db:dataTab.exportJson'), onClick: () => tableData.handleExport('json') },
    ]

    const refreshMeta = useCallback(async () => {
        await Promise.all([loadStructure(), loadDDL()])
    }, [loadStructure, loadDDL])

    const totalDirtyCount = tableData.dirtyCount + structEditor.structDirtyState.totalDirty
    const discardAll = useCallback(() => {
        tableData.handleDiscardAll()
        structEditor.handleDiscardStructChanges()
    }, [tableData.handleDiscardAll, structEditor.handleDiscardStructChanges])

    return (
        <div className={s.dataWrap} inert={tableData.saving} tabIndex={-1} onKeyDown={handleWrapperKeyDown}>
            <DraftGuard scope={scope} tabKey={tabKey} name={[dbName, schema, tableName].filter(Boolean).join('.')}
                count={totalDirtyCount} structCount={structEditor.structDirtyState.totalDirty}
                saving={tableData.saving} unknown={tableData.unknown}
                save={() => tableData.handleSaveAll(undefined, undefined, false)} discard={discardAll} />
            <div className={s.tableHead}>
                <Segmented
                    size="sm"
                    className={s.segmented}
                    value={viewMode}
                    onValueChange={(v) => setViewMode(v as any)}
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
                        <Button size="sm" variant="link" className={s.clearAllBtn} onClick={tableData.handleClearAllFilters}>
                            {t('db:dataTab.clearAll')}
                        </Button>
                    </div>
                )}

                <div className={s.crudActions}>
                    {viewMode === 'struct' && (
                        <Inline gap={6}>
                            <Button size="sm" icon={<Plus size={13} />} onClick={structEditor.handleAddStructCol}>
                                {t('db:dataTab.addColumn')}
                            </Button>
                            <Tooltip content={t('db:dataTab.saveStructTooltip')}>
                                <Button
                                    size="sm"
                                    variant={structEditor.structDirtyState.isDirty ? 'primary' : 'secondary'}
                                    icon={<Save size={13} />}
                                    disabled={!structEditor.structDirtyState.isDirty}
                                    onClick={structEditor.handleSaveStructChanges}
                                >
                                    {t('db:dataTab.saveChanges')} {structEditor.structDirtyState.totalDirty > 0 ? `(${structEditor.structDirtyState.totalDirty})` : ''}
                                </Button>
                            </Tooltip>
                            {structEditor.structDirtyState.isDirty && (
                                <Button size="sm" onClick={structEditor.handleDiscardStructChanges}>
                                    {t('db:dataTab.discard')}
                                </Button>
                            )}
                        </Inline>
                    )}

                    {viewMode === 'index' && (
                        <Button size="sm" icon={<Plus size={13} />} onClick={() => setCreateIndexOpen(true)}>
                            {t('db:dataTab.addIndex')}
                        </Button>
                    )}

                    {viewMode === 'constraints' && (
                        <Button size="sm" icon={<Plus size={13} />} onClick={() => setCreateConstraintOpen(true)}>
                            {t('db:dataTab.addConstraint')}
                        </Button>
                    )}

                    {viewMode === 'data' && (
                        <Inline gap={6}>
                            <Button size="sm" icon={<Plus size={13} />} disabled={tableData.loading || tableData.saving} onClick={tableData.handleAddNewRow}>
                                {t('db:dataTab.addRow')}
                            </Button>
                            <Tooltip content={t('db:dataTab.saveTooltip')}>
                                <Button
                                    size="sm"
                                    variant={tableData.dirtyCount > 0 ? 'primary' : 'secondary'}
                                    icon={<Save size={13} />}
                                    disabled={tableData.dirtyCount === 0 || tableData.saving || tableData.unknown}
                                    loading={tableData.saving}
                                    onClick={() => tableData.handleSaveAll()}
                                >
                                    {t('db:dataTab.saveChanges')} {tableData.dirtyCount > 0 ? `(${tableData.dirtyCount})` : ''}
                                </Button>
                            </Tooltip>
                            {tableData.dirtyCount > 0 && (
                                <Button size="sm" onClick={tableData.handleDiscardAll} disabled={tableData.saving}>
                                    {t('db:dataTab.discard')}
                                </Button>
                            )}
                            {adapter.exportToFile && (
                                <Dropdown items={exportMenuItems}>
                                    <Button size="sm" icon={<Download size={13} />}>{t('db:dataTab.export')}</Button>
                                </Dropdown>
                            )}
                        </Inline>
                    )}

                    <Tooltip content={t('db:dataTab.refresh')}>
                        <Button
                            size="sm"
                            icon={<RotateCw size={13} />}
                            loading={tableData.loading}
                            onClick={() => {
                                if (viewMode === 'data') void tableData.loadData(tableData.page, tableData.pageSize, tableData.activeWhere)
                                else if (viewMode === 'struct' || viewMode === 'index' || viewMode === 'constraints') void loadStructure()
                                else void loadDDL()
                            }}
                        />
                    </Tooltip>
                </div>
            </div>

            {tableData.completed > 0 && (
                <div role="status" className={s.savedBanner}>
                    {t('workspace.saved', { count: tableData.completed })}
                </div>
            )}
            {tableData.unknown && <div role="alert" className={s.unknown}>
                {t('workspace.uncertain')}
                <Button size="sm" onClick={() => tableData.setUnknown(false)}>{t('workspace.verified')}</Button>
            </div>}
            {viewMode === 'data' && tableData.queryError && <DbNotice error={tableData.queryError} />}
            {viewMode === 'data' && (
                <DbDataGridView
                    adapter={adapter}
                    tableName={tableName}
                    loading={tableData.loading || tableData.saving}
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
                        void tableData.loadData(size === tableData.pageSize ? p : 1, size)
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
