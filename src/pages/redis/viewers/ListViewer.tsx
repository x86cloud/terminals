import { useState, useMemo } from 'react'
import { DataTable, type DataTableColumn, Input, Button, Inline, Tooltip, Modal, Drawer, Tag, Popconfirm, toast } from '@/components/ui'
import { Search, Plus, Trash2, Edit3, Eye, Copy, CornerDownLeft, CornerDownRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CodeEditor from '@/components/CodeEditor'
import { API } from '@/api'
import { RedisSessionInfo, RedisValue } from '@/types'
import { formatBytes, quoteRedisArg } from '../redisTypes'
import { copyText } from '@/utils'
import s from './viewers.module.less'

interface Props {
    session: RedisSessionInfo
    selected: string
    value: RedisValue
    onReload: () => void
    flash?: (m: string) => void
}

interface ListRow {
    index: number
    val: string
    size: number
}

export default function ListViewer({ session, selected, value, onReload, flash }: Props) {
    const { t } = useTranslation('redis')
    const [searchText, setSearchText] = useState('')
    const [popModal, setPopModal] = useState<{ open: boolean; left: boolean; value: string }>({
        open: false,
        left: true,
        value: '',
    })

    // Push Modal
    const [pushModalOpen, setPushModalOpen] = useState(false)
    const [pushDirection, setPushDirection] = useState<'left' | 'right'>('right')
    const [pushContent, setPushContent] = useState('')
    const [pushing, setPushing] = useState(false)

    // Edit Item Modal (LSET)
    const [editModalOpen, setEditModalOpen] = useState(false)
    const [editIndex, setEditIndex] = useState<number>(0)
    const [editContent, setEditContent] = useState('')
    const [editing, setEditing] = useState(false)

    // Inspect Drawer
    const [inspectDrawer, setInspectDrawer] = useState<{ open: boolean; index: number; val: string }>({
        open: false,
        index: 0,
        val: '',
    })

    // Parse list items
    const rows = useMemo<ListRow[]>(() => {
        if (Array.isArray(value.rawJson)) {
            return value.rawJson.map((v, i) => {
                const str = String(v ?? '')
                return {
                    index: i,
                    val: str,
                    size: new Blob([str]).size,
                }
            })
        }
        if (typeof value.value === 'string' && value.value.length > 0) {
            return value.value.split('\n').map((v, i) => ({
                index: i,
                val: v,
                size: new Blob([v]).size,
            }))
        }
        return []
    }, [value.rawJson, value.value])

    const filteredRows = useMemo(() => {
        if (!searchText.trim()) return rows
        const query = searchText.toLowerCase().trim()
        return rows.filter((r) => r.val.toLowerCase().includes(query))
    }, [rows, searchText])

    const handlePush = async () => {
        if (!pushContent.trim()) {
            toast.warning(t('viewers.list.reqPush'))
            return
        }
        setPushing(true)
        try {
            await API.redisListPush(session.id, selected, pushContent, pushDirection === 'left')
            toast.success(pushDirection === 'left' ? t('viewers.list.pushLeftSuccess') : t('viewers.list.pushRightSuccess'))
            setPushModalOpen(false)
            setPushContent('')
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.list.pushFail', { error: e?.message || e }))
        } finally {
            setPushing(false)
        }
    }

    const handlePop = async (left: boolean) => {
        try {
            const popped = await API.redisListPop(session.id, selected, left)
            setPopModal({ open: true, left, value: popped || '(nil)' })
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.list.popFail', { error: e?.message || e }))
        }
    }

    const handleSaveEdit = async () => {
        setEditing(true)
        try {
            // LSET key index value
            const res = await API.redisRaw(session.id, `LSET ${quoteRedisArg(selected)} ${editIndex} ${quoteRedisArg(editContent)}`)
            if (res && res.result && String(res.result).startsWith('ERR')) {
                throw new Error(String(res.result))
            }
            toast.success(t('viewers.list.itemUpdated', { idx: editIndex }))
            setEditModalOpen(false)
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.list.editFail', { error: e?.message || e }))
        } finally {
            setEditing(false)
        }
    }

    const handleDeleteItem = async (row: ListRow) => {
        try {
            // LREM key 1 value
            await API.redisRaw(session.id, `LREM ${quoteRedisArg(selected)} 1 ${quoteRedisArg(row.val)}`)
            toast.success(t('viewers.list.itemDeleted'))
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.list.deleteFail', { error: e?.message || e }))
        }
    }

    const columns: DataTableColumn<ListRow>[] = [
        {
            title: t('viewers.list.colIndex'),
            dataIndex: 'index',
            key: 'index',
            width: 110,
            render: (idx: number) => (
                <Tag tone="blue" style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                    [{idx}]
                </Tag>
            ),
        },
        {
            title: t('viewers.list.colValue'),
            dataIndex: 'val',
            key: 'val',
            ellipsis: true,
            render: (val: string, row: ListRow) => {
                const isJson = /^\s*[[{]/.test(val)
                return (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span
                            className={s.cellValue}
                            title={t('viewers.list.clickInspect')}
                            onClick={() => setInspectDrawer({ open: true, index: row.index, val })}
                        >
                            {val}
                        </span>
                        {isJson && <Tag tone="blue" style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px' }}>JSON</Tag>}
                    </div>
                )
            },
        },
        {
            title: t('viewers.common.colSize'),
            dataIndex: 'size',
            key: 'size',
            width: 90,
            render: (size: number) => (
                <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{formatBytes(size)}</span>
            ),
        },
        {
            title: t('viewers.common.colAction'),
            key: 'actions',
            width: 120,
            align: 'right' as const,
            render: (_: any, row: ListRow) => (
                <Inline gap={2}>
                    <Tooltip content={t('viewers.common.inspect')}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<Eye size={12} />}
                            onClick={() => setInspectDrawer({ open: true, index: row.index, val: row.val })}
                        />
                    </Tooltip>
                    <Tooltip content={t('viewers.list.editLset')}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<Edit3 size={12} />}
                            onClick={() => {
                                setEditIndex(row.index)
                                setEditContent(row.val)
                                setEditModalOpen(true)
                            }}
                        />
                    </Tooltip>
                    <Popconfirm
                        title={t('viewers.list.deleteConfirm')}
                        onConfirm={() => handleDeleteItem(row)}
                        confirmText={t('viewers.common.delete')}
                        cancelText={t('viewers.common.cancel')}
                        danger
                    >
                        <Tooltip content={t('viewers.list.deleteTooltip')}>
                            <Button size="sm" variant="danger-ghost" icon={<Trash2 size={12} />} />
                        </Tooltip>
                    </Popconfirm>
                </Inline>
            ),
        },
    ]

    return (
        <div className={s.viewerContainer}>
            <div className={s.viewerToolbar}>
                <div className={s.toolbarLeft}>
                    <Input
                        size="sm"
                        prefix={<Search size={12} style={{ color: 'var(--text-dim)' }} />}
                        placeholder={t('viewers.list.searchPlaceholder')}
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        allowClear
                        className={s.searchInput}
                    />
                    <span className={s.countBadge}>
                        {t('viewers.list.totalElements', { count: rows.length })}
                        {searchText && t('viewers.list.filteredElements', { count: filteredRows.length })}
                    </span>
                </div>

                <div className={s.toolbarRight}>
                    <Tooltip content={t('viewers.list.lpopTooltip')}>
                        <Button size="sm" disabled={rows.length === 0} onClick={() => handlePop(true)}>
                            {t('viewers.list.lpopBtn')}
                        </Button>
                    </Tooltip>
                    <Tooltip content={t('viewers.list.rpopTooltip')}>
                        <Button size="sm" disabled={rows.length === 0} onClick={() => handlePop(false)}>
                            {t('viewers.list.rpopBtn')}
                        </Button>
                    </Tooltip>
                    <Button
                        size="sm"
                        icon={<CornerDownLeft size={12} />}
                        onClick={() => {
                            setPushDirection('left')
                            setPushContent('')
                            setPushModalOpen(true)
                        }}
                    >
                        {t('viewers.list.lpushBtn')}
                    </Button>
                    <Button
                        size="sm"
                        variant="primary"
                        icon={<CornerDownRight size={12} />}
                        onClick={() => {
                            setPushDirection('right')
                            setPushContent('')
                            setPushModalOpen(true)
                        }}
                    >
                        {t('viewers.list.rpushBtn')}
                    </Button>
                </div>
            </div>

            <div className={s.tableArea}>
                <DataTable
                    size="sm"
                    rowKey="index"
                    dataSource={filteredRows}
                    columns={columns}
                    pagination={{
                        pageSize: 50,
                        pageSizeOptions: ['20', '50', '100', '200'],
                        showSizeChanger: true,
                        showTotal: (total) => t('viewers.common.totalRecords', { total }),
                    }}
                    emptyText={
                        <div className={s.emptyTip}>
                            <span>{t('viewers.list.emptyList')}</span>
                            <Button
                                size="sm"
                                variant="primary"
                                icon={<Plus size={12} />}
                                onClick={() => {
                                    setPushDirection('right')
                                    setPushModalOpen(true)
                                }}
                            >
                                {t('viewers.list.pushFirst')}
                            </Button>
                        </div>
                    }
                />
            </div>

            {/* Push Modal */}
            <Modal
                title={pushDirection === 'left' ? t('viewers.list.lpushModalTitle') : t('viewers.list.rpushModalTitle')}
                open={pushModalOpen}
                onOpenChange={setPushModalOpen}
                width={540}
                footer={
                    <>
                        <Button size="sm" onClick={() => setPushModalOpen(false)} disabled={pushing}>
                            {t('viewers.common.cancel')}
                        </Button>
                        <Button size="sm" variant="primary" loading={pushing} onClick={handlePush}>
                            {t('viewers.list.pushEnqueue')}
                        </Button>
                    </>
                }
            >
                <div style={{ marginTop: 16 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>{t('viewers.list.elemContentLabel')}</div>
                    <CodeEditor
                        value={pushContent}
                        onChange={setPushContent}
                        lang={/^\s*[[{]/.test(pushContent) ? 'json' : 'plain'}
                        height="180px"
                        bordered
                        placeholder={t('viewers.list.elemContentPlaceholder')}
                    />
                </div>
            </Modal>

            {/* Edit Item Modal */}
            <Modal
                title={t('viewers.list.editItemTitle', { idx: editIndex })}
                open={editModalOpen}
                onOpenChange={setEditModalOpen}
                width={540}
                footer={
                    <>
                        <Button size="sm" onClick={() => setEditModalOpen(false)} disabled={editing}>
                            {t('viewers.common.cancel')}
                        </Button>
                        <Button size="sm" variant="primary" loading={editing} onClick={handleSaveEdit}>
                            {t('viewers.list.updateBtn')}
                        </Button>
                    </>
                }
            >
                <div style={{ marginTop: 16 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>{t('viewers.list.newElemContent')}</div>
                    <CodeEditor
                        value={editContent}
                        onChange={setEditContent}
                        lang={/^\s*[[{]/.test(editContent) ? 'json' : 'plain'}
                        height="200px"
                        bordered
                    />
                </div>
            </Modal>

            {/* Pop Result Modal */}
            <Modal
                title={popModal.left ? t('viewers.list.lpopTitle') : t('viewers.list.rpopTitle')}
                open={popModal.open}
                onOpenChange={(open) => setPopModal((p) => ({ ...p, open }))}
                footer={
                    <Button size="sm" variant="primary" onClick={() => setPopModal((p) => ({ ...p, open: false }))}>
                        {t('viewers.list.popOk')}
                    </Button>
                }
            >
                <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>{t('viewers.list.popRemoved')}</div>
                    <CodeEditor value={popModal.value} onChange={() => {}} lang="plain" readOnly height="120px" />
                </div>
            </Modal>

            {/* Inspect Drawer */}
            <Drawer
                title={t('viewers.list.inspectTitle', { idx: inspectDrawer.index })}
                open={inspectDrawer.open}
                onOpenChange={(open) => { if (!open) setInspectDrawer({ open: false, index: 0, val: '' }) }}
                size={600}
                headerExtra={
                    <Inline gap={6}>
                        <Button size="sm" icon={<Copy size={12} />} onClick={async () => { if (await copyText(inspectDrawer.val)) toast.success(t('viewers.common.copiedVal')) }}>
                            {t('viewers.common.copy')}
                        </Button>
                        <Button
                            size="sm"
                            variant="primary"
                            icon={<Edit3 size={12} />}
                            onClick={() => {
                                setInspectDrawer({ open: false, index: 0, val: '' })
                                setEditIndex(inspectDrawer.index)
                                setEditContent(inspectDrawer.val)
                                setEditModalOpen(true)
                            }}
                        >
                            {t('viewers.common.edit')}
                        </Button>
                    </Inline>
                }
            >
                <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                        {t('viewers.common.lengthAndSize', { length: inspectDrawer.val.length, size: formatBytes(new Blob([inspectDrawer.val]).size) })}
                    </div>
                    <div style={{ flex: 1, minHeight: 0 }}>
                        <CodeEditor
                            value={inspectDrawer.val}
                            onChange={() => {}}
                            lang={/^\s*[[{]/.test(inspectDrawer.val) ? 'json' : 'plain'}
                            readOnly
                            height="100%"
                            lineNumbers
                        />
                    </div>
                </div>
            </Drawer>
        </div>
    )
}
