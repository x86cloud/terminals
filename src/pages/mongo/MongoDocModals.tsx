import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, App, Button, Dropdown, MenuProps, Modal, Tag } from 'antd'
import { Code, Copy, CopyPlus, Edit, FileText, Trash2 } from 'lucide-react'
import { API } from '@/api'
import { copyText, errorMessage } from '@/utils'
import { MongoCollectionStats } from '@/types'
import CodeEditor from '@/components/CodeEditor'
import { ConfirmModal, ConfirmState } from '@/components/Modal'
import IoModal from './IoModal'
import type { ParsedMongoRow } from './useMongoDocuments'

interface ContextMenuState {
    open: boolean
    x: number
    y: number
    rowIdx: number
    col?: string
}

interface Props {
    id: string
    db: string
    collection: string
    docs: string[]
    parsedRows: ParsedMongoRow[]
    combinedFilterJSON: string
    pageSize: number
    runQuery: (targetPage?: number, currentLimit?: number) => Promise<void>
    contextMenu: ContextMenuState | null
    setContextMenu: (v: ContextMenuState | null) => void
    openUpdate: (raw: string) => void
    openReplace: (raw: string) => void
    deleteDoc: (raw: string) => void
    editOpen: { mode: 'insert' | 'update' | 'replace'; raw?: string } | null
    setEditOpen: (v: { mode: 'insert' | 'update' | 'replace'; raw?: string } | null) => void
    editorText: string
    setEditorText: (v: string) => void
    editorBusy: boolean
    editorError: string
    handleSaveDocModal: () => Promise<void>
    statsModalOpen: boolean
    setStatsModalOpen: (v: boolean) => void
    statsBusy: boolean
    stats: MongoCollectionStats | null
    ioExportOpen: boolean
    setIoExportOpen: (v: boolean) => void
    cellModal: { open: boolean; colKey: string; docId: any; rawRow: any; text: string } | null
    setCellModal: React.Dispatch<React.SetStateAction<{ open: boolean; colKey: string; docId: any; rawRow: any; text: string } | null>>
    cellModalBusy: boolean
    cellModalError: string
    setCellModalError: (v: string) => void
    handleSaveCellModal: () => Promise<void>
    confirm: ConfirmState
    onCancelConfirm: () => void
}

export default function MongoDocModals({
    id, db, collection, docs, parsedRows, combinedFilterJSON, pageSize, runQuery,
    contextMenu, setContextMenu, openUpdate, openReplace, deleteDoc,
    editOpen, setEditOpen, editorText, setEditorText, editorBusy, editorError, handleSaveDocModal,
    statsModalOpen, setStatsModalOpen, statsBusy, stats,
    ioExportOpen, setIoExportOpen,
    cellModal, setCellModal, cellModalBusy, cellModalError, setCellModalError, handleSaveCellModal,
    confirm, onCancelConfirm,
}: Props) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()

    const contextMenuItems: MenuProps['items'] = useMemo(() => {
        if (!contextMenu) return []
        const row = parsedRows[contextMenu.rowIdx]
        if (!row) return []
        const raw = row.__raw
        const idStr = row._id !== undefined ? row.__idStr : ''

        return [
            {
                key: 'edit',
                icon: <Edit size={13} />,
                label: t('mongo.data.actions.editDocSet', '编辑文档 ($set)'),
                onClick: () => openUpdate(raw),
            },
            {
                key: 'replace',
                icon: <FileText size={13} />,
                label: t('mongo.data.actions.replaceWholeDoc', '替换整个文档'),
                onClick: () => openReplace(raw),
            },
            { type: 'divider' },
            {
                key: 'copy-cell',
                icon: <Copy size={13} />,
                label: t('mongo.data.actions.copyCellVal', '复制当前单元格值'),
                onClick: async () => {
                    const col = contextMenu.col
                    if (col && row[col] !== undefined) {
                        const cellText = typeof row[col] === 'object' ? JSON.stringify(row[col]) : String(row[col])
                        if (await copyText(cellText)) message.success(t('mongo.data.actions.copiedCellVal', '已复制单元格内容'))
                    }
                },
            },
            {
                key: 'copy-json',
                icon: <Code size={13} />,
                label: t('mongo.data.actions.copyDocJson', '复制完整文档 JSON'),
                onClick: async () => {
                    if (await copyText(row.__pretty)) message.success(t('mongo.data.actions.copiedDocJson', '已复制文档 JSON'))
                },
            },
            ...(idStr
                ? [{
                    key: 'copy-id',
                    icon: <Copy size={13} />,
                    label: t('mongo.data.actions.copyDocId', { id: idStr, defaultValue: `复制 _id (${idStr})` }),
                    onClick: async () => {
                        if (await copyText(idStr)) message.success(t('mongo.data.actions.copiedDocId', '已复制 _id 到剪贴板'))
                    },
                }]
                : []),
            {
                key: 'clone-doc',
                icon: <CopyPlus size={13} />,
                label: t('mongo.data.actions.cloneDoc', '克隆并插入新文档'),
                onClick: async () => {
                    try {
                        const cloned = JSON.parse(raw)
                        delete cloned._id
                        await API.mongoInsertOne(id, db, collection, JSON.stringify(cloned))
                        message.success(t('mongo.data.actions.cloneSuccess', '已克隆文档并保存'))
                        void runQuery(1, pageSize)
                    } catch (e) {
                        message.error(errorMessage(e))
                    }
                },
            },
            { type: 'divider' },
            {
                key: 'delete',
                icon: <Trash2 size={13} />,
                danger: true,
                label: t('mongo.data.actions.deleteDoc', '删除此文档'),
                onClick: () => deleteDoc(raw),
            },
        ]
    }, [collection, contextMenu, db, deleteDoc, id, message, openReplace, openUpdate, pageSize, parsedRows, runQuery, t])

    return (
        <>
            {contextMenu && (
                <Dropdown menu={{ items: contextMenuItems }} open={contextMenu.open} onOpenChange={(v) => !v && setContextMenu(null)}>
                    <span style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y, width: 1, height: 1, pointerEvents: 'none' }} />
                </Dropdown>
            )}

            {editOpen && (
                <Modal
                    open={true}
                    title={
                        editOpen.mode === 'insert'
                            ? t('mongo.data.actions.insertTitle', '添加新文档')
                            : editOpen.mode === 'replace'
                                ? t('mongo.data.actions.replaceTitle', '替换完整文档')
                                : t('mongo.data.actions.updateTitle', '更新文档（支持 $set 等修改器）')
                    }
                    onCancel={() => setEditOpen(null)}
                    onOk={handleSaveDocModal}
                    confirmLoading={editorBusy}
                    okText={editOpen.mode === 'insert' ? t('mongo.data.actions.insertBtn', '插入') : t('mongo.data.actions.saveUpdate', '保存更新')}
                    cancelText={t('common:cancel', '取消')}
                    width={600}
                >
                    <div style={{ marginTop: 8 }}>
                        <CodeEditor lang="json" height="280px" value={editorText} onChange={setEditorText} />
                    </div>
                    {editorError && (
                        <div style={{ marginTop: 8 }}>
                            <Alert type="error" showIcon message={editorError} />
                        </div>
                    )}
                </Modal>
            )}

            {statsModalOpen && (
                <Modal
                    open={true}
                    title={t('mongo.data.actions.collStatsTitle', { coll: collection, defaultValue: `${collection} 集合统计` })}
                    onCancel={() => setStatsModalOpen(false)}
                    footer={[<Button key="close" type="primary" onClick={() => setStatsModalOpen(false)}>{t('mongo.data.actions.close', '关闭')}</Button>]}
                    width={440}
                >
                    {statsBusy ? (
                        <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-dim)' }}>{t('mongo.data.actions.loading', '加载中…')}</div>
                    ) : stats ? (
                        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
                            <tbody>
                                {[
                                    [t('mongo.data.actions.docCount', '文档总数'), String(stats.count)],
                                    [t('mongo.data.actions.dataSize', '数据大小'), String(stats.size)],
                                    [t('mongo.data.actions.avgObjSize', '平均文档大小'), String(stats.avgObjSize)],
                                    [t('mongo.data.actions.storageSize', '存储占用大小'), String(stats.storageSize)],
                                    [t('mongo.data.actions.totalIndexSize', '索引总大小'), String(stats.totalIndexSize)],
                                    [t('mongo.data.actions.indexCount', '索引数量'), String(stats.nindexes)],
                                ].map(([label, val]) => (
                                    <tr key={label} style={{ borderBottom: '1px solid var(--border)' }}>
                                        <th style={{ textAlign: 'left', padding: '8px 4px', color: 'var(--text-dim)', fontSize: 12 }}>{label}</th>
                                        <td style={{ textAlign: 'right', padding: '8px 4px', fontWeight: 600, fontSize: 12 }}>{val}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <div style={{ color: 'var(--text-dim)', padding: 12 }}>{t('mongo.data.actions.noStats', '无法获取统计信息')}</div>
                    )}
                </Modal>
            )}

            {ioExportOpen && (
                <IoModal sessionId={id} db={db} coll={collection} currentDocs={docs} filter={combinedFilterJSON} onClose={() => setIoExportOpen(false)} />
            )}

            {cellModal && (
                <Modal
                    title={
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span>{t('mongo.data.actions.cellModalTitle', '字段详情与在线编辑')}</span>
                            <Tag color="blue" style={{ fontFamily: 'monospace', fontSize: 12 }}>{cellModal.colKey}</Tag>
                            {cellModal.docId !== undefined && (
                                <Tag color="default" style={{ fontSize: 11, color: 'var(--text-dim)' }}>_id: {JSON.stringify(cellModal.docId)}</Tag>
                            )}
                        </div>
                    }
                    open={cellModal.open}
                    width={760}
                    destroyOnHidden
                    onCancel={() => setCellModal(null)}
                    footer={[
                        <Button key="copy" icon={<Copy size={13} />} onClick={async () => { if (await copyText(cellModal.text)) message.success(t('mongo.data.actions.copiedCellContent', '已复制完整字段内容')) }}>
                            {t('mongo.data.actions.copyContent', '复制内容')}
                        </Button>,
                        <Button
                            key="format"
                            onClick={() => {
                                try {
                                    const parsed = JSON.parse(cellModal.text)
                                    setCellModal((prev) => (prev ? { ...prev, text: JSON.stringify(parsed, null, 2) } : null))
                                    setCellModalError('')
                                    message.success(t('mongo.data.actions.jsonFormatted', 'JSON 已格式化'))
                                } catch (e: any) {
                                    setCellModalError(t('mongo.data.actions.formatFail', { error: e?.message, defaultValue: `格式化失败: ${e?.message}` }))
                                }
                            }}
                        >
                            {t('mongo.data.actions.formatJson', '格式化 JSON')}
                        </Button>,
                        <Button key="cancel" onClick={() => setCellModal(null)}>{t('common:cancel', '取消')}</Button>,
                        <Button key="save" type="primary" loading={cellModalBusy} onClick={handleSaveCellModal}>{t('mongo.data.actions.saveChangesSet', '保存修改 ($set)')}</Button>,
                    ]}
                >
                    {cellModalError && <Alert type="error" showIcon message={cellModalError} style={{ marginBottom: 10 }} />}
                    <CodeEditor lang="json" height="380px" value={cellModal.text} onChange={(v) => setCellModal((prev) => (prev ? { ...prev, text: v } : null))} onModEnter={handleSaveCellModal} />
                </Modal>
            )}

            <ConfirmModal state={confirm} onCancel={onCancelConfirm} />
        </>
    )
}
