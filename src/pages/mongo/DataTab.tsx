import { useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { App, Button, Popconfirm, Segmented, Tag, Tooltip } from 'antd'
import {
    Activity,
    BarChart2,
    ChevronDown,
    ChevronRight,
    Code,
    Download,
    Layers,
    Plus,
    RotateCw,
    SlidersHorizontal,
    Table as TableIcon,
    Trash2,
    X,
} from 'lucide-react'
import { MongoSessionInfo } from '@/types'
import IndexesTab from './IndexesTab'
import SchemaTab from './SchemaTab'
import ChangeStreamTab from './ChangeStreamTab'
import { useMongoDocuments, ParsedMongoRow } from './useMongoDocuments'
import MongoDocumentsView from './MongoDocumentsView'
import MongoDocModals from './MongoDocModals'
import d from './DataTab.module.less'

interface Props {
    session: MongoSessionInfo
    db: string
    collection: string
    initialSubTab?: 'documents' | 'indexes' | 'schema' | 'stream'
    active?: boolean
    onClose?: () => void
}

export default function DataTab({
    session,
    db,
    collection,
    initialSubTab = 'documents',
    active = true,
    onClose,
}: Props) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()
    const id = session.id

    const doc = useMongoDocuments(id, db, collection, initialSubTab)
    const [contextMenu, setContextMenu] = useState<{
        open: boolean
        x: number
        y: number
        rowIdx: number
        col?: string
    } | null>(null)

    const handleContextMenu = useCallback((x: number, y: number, rowIdx: number, col?: string) => {
        setContextMenu({ open: true, x, y, rowIdx, col })
    }, [])

    const handleOpenCellModal = useCallback(
        (colKey: string, docId: any, rawRow: ParsedMongoRow, text: string) => {
            doc.setCellModal({ open: true, colKey, docId, rawRow, text })
            doc.setCellModalError('')
        },
        [doc]
    )

    const handleCopySuccess = useCallback((msg: string) => {
        message.success(msg)
    }, [message])

    return (
        <div className={d.dataWrap}>
            <div className={d.tableHead}>
                <div className={d.tableNameWrap}>
                    <span className={d.dbTag}>{db}</span>
                    <span className={d.collName} title={collection}>{collection}</span>
                    <span className={d.countBadge}>
                        <Tag color="blue">{t('mongo.data.actions.totalDocs', { count: doc.total, defaultValue: `${doc.total} 文档` })}</Tag>
                        {doc.duration > 0 && <span style={{ color: 'var(--text-faint)' }}>{doc.duration}ms</span>}
                    </span>
                </div>

                <Segmented
                    size="small"
                    value={doc.subTab}
                    onChange={(v) => doc.setSubTab(v as any)}
                    options={[
                        { label: t('mongo.data.subTabs.documents', '文档数据'), value: 'documents', icon: <TableIcon size={12} /> },
                        { label: t('mongo.data.subTabs.indexes', '索引管理'), value: 'indexes', icon: <Layers size={12} /> },
                        { label: t('mongo.data.subTabs.schema', '结构校验'), value: 'schema', icon: <SlidersHorizontal size={12} /> },
                        { label: t('mongo.data.subTabs.stream', '变更流'), value: 'stream', icon: <Activity size={12} /> },
                    ]}
                />

                <div className={d.crudActions}>
                    {doc.subTab === 'documents' && (
                        <>
                            <Segmented
                                size="small"
                                value={doc.viewMode}
                                onChange={(v) => doc.setViewMode(v as any)}
                                options={[
                                    { label: t('mongo.data.actions.viewTable', '表格'), value: 'table', icon: <TableIcon size={12} /> },
                                    { label: t('mongo.data.actions.viewJson', 'JSON'), value: 'json', icon: <Code size={12} /> },
                                ]}
                            />
                            <Button size="small" type="primary" icon={<Plus size={12} />} onClick={doc.openInsert}>
                                {t('mongo.data.actions.insertDoc', '添加文档')}
                            </Button>
                            <Button
                                size="small"
                                icon={doc.showBuilder ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                onClick={() => doc.setShowBuilder((v) => !v)}
                            >
                                {t('mongo.data.actions.queryFilter', '查询过滤')}
                            </Button>
                            <Button size="small" icon={<Download size={12} />} onClick={() => doc.setIoExportOpen(true)}>
                                {t('mongo.data.actions.export', '导出')}
                            </Button>
                            <Button size="small" icon={<BarChart2 size={12} />} onClick={doc.openStats}>
                                {t('mongo.data.actions.stats', '统计')}
                            </Button>
                            <Popconfirm
                                title={t('mongo.data.actions.truncatePopConfirm', '确定要清空该集合中的所有文档吗？')}
                                okText={t('mongo.data.actions.confirmTruncate', '确定清空')}
                                cancelText={t('common:cancel', '取消')}
                                okButtonProps={{ danger: true }}
                                onConfirm={doc.truncateCollection}
                            >
                                <Button size="small" danger icon={<Trash2 size={12} />}>
                                    {t('mongo.data.actions.truncate', '清空')}
                                </Button>
                            </Popconfirm>
                        </>
                    )}

                    <Tooltip title={t('mongo.data.actions.refresh', '刷新')}>
                        <Button size="small" icon={<RotateCw size={12} />} loading={doc.busy} onClick={() => doc.runQuery(doc.page, doc.pageSize)} />
                    </Tooltip>
                    {onClose && (
                        <Tooltip title={t('common:close', '关闭')}>
                            <Button size="small" type="text" icon={<X size={13} />} onClick={onClose} />
                        </Tooltip>
                    )}
                </div>
            </div>

            {doc.subTab === 'indexes' && <IndexesTab session={session} db={db} collection={collection} />}
            {doc.subTab === 'schema' && <SchemaTab session={session} db={db} collection={collection} />}
            {doc.subTab === 'stream' && (
                <ChangeStreamTab session={session} db={db} collection={collection} active={active} />
            )}
            {doc.subTab === 'documents' && (
                <MongoDocumentsView
                    viewMode={doc.viewMode}
                    showBuilder={doc.showBuilder}
                    filterText={doc.filterText}
                    setFilterText={doc.setFilterText}
                    projectionText={doc.projectionText}
                    setProjectionText={doc.setProjectionText}
                    sortText={doc.sortText}
                    setSortText={doc.setSortText}
                    onResetBuilder={() => {
                        doc.setFilterText('{}')
                        doc.setProjectionText('')
                        doc.setSortText('{}')
                        doc.setFilters({})
                    }}
                    busy={doc.busy}
                    error={doc.error}
                    parsedRows={doc.parsedRows}
                    dynamicColumns={doc.dynamicColumns}
                    colWidths={doc.colWidths}
                    setColWidths={doc.setColWidths}
                    filters={doc.filters}
                    setFilters={doc.setFilters}
                    selectedIdx={doc.selectedIdx}
                    setSelectedIdx={doc.setSelectedIdx}
                    page={doc.page}
                    pageSize={doc.pageSize}
                    total={doc.total}
                    setPageSize={doc.setPageSize}
                    runQuery={doc.runQuery}
                    openUpdate={doc.openUpdate}
                    deleteDoc={doc.deleteDoc}
                    onContextMenu={handleContextMenu}
                    onOpenCellModal={handleOpenCellModal}
                    onCopySuccess={handleCopySuccess}
                />
            )}

            <MongoDocModals
                id={id}
                db={db}
                collection={collection}
                docs={doc.docs}
                parsedRows={doc.parsedRows}
                combinedFilterJSON={doc.combinedFilterJSON}
                pageSize={doc.pageSize}
                runQuery={doc.runQuery}
                contextMenu={contextMenu}
                setContextMenu={setContextMenu}
                openUpdate={doc.openUpdate}
                openReplace={doc.openReplace}
                deleteDoc={doc.deleteDoc}
                editOpen={doc.editOpen}
                setEditOpen={doc.setEditOpen}
                editorText={doc.editorText}
                setEditorText={doc.setEditorText}
                editorBusy={doc.editorBusy}
                editorError={doc.editorError}
                handleSaveDocModal={doc.handleSaveDocModal}
                statsModalOpen={doc.statsModalOpen}
                setStatsModalOpen={doc.setStatsModalOpen}
                statsBusy={doc.statsBusy}
                stats={doc.stats}
                ioExportOpen={doc.ioExportOpen}
                setIoExportOpen={doc.setIoExportOpen}
                cellModal={doc.cellModal}
                setCellModal={doc.setCellModal}
                cellModalBusy={doc.cellModalBusy}
                cellModalError={doc.cellModalError}
                setCellModalError={doc.setCellModalError}
                handleSaveCellModal={doc.handleSaveCellModal}
                confirm={doc.confirm}
                onCancelConfirm={() => doc.setConfirm(doc.emptyConfirm)}
            />
        </div>
    )
}
