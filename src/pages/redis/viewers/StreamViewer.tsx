import { useState, useMemo, useEffect } from 'react'
import { Input, Button, Inline, Tooltip, Modal, Popconfirm, Pagination, toast } from '@/components/ui'
import { Search, Plus, Trash2, Copy, Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CodeEditor from '@/components/CodeEditor'
import { API } from '@/api'
import { RedisSessionInfo, RedisValue } from '@/types'
import { copyText } from '@/utils'
import { quoteRedisArg } from '../redisTypes'
import s from './viewers.module.less'

interface Props {
    session: RedisSessionInfo
    selected: string
    value: RedisValue
    onReload: () => void
    flash?: (m: string) => void
}

interface StreamMessage {
    id: string
    timestampStr?: string
    fields: Record<string, any>
}

export default function StreamViewer({ session, selected, value, onReload, flash }: Props) {
    const { t } = useTranslation('redis')
    const [searchText, setSearchText] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(20)

    useEffect(() => {
        setPage(1)
    }, [searchText, selected])

    // Add Entry Modal
    const [addModalOpen, setAddModalOpen] = useState(false)
    const [entryId, setEntryId] = useState('*')
    const [fieldsText, setFieldsText] = useState('{\n  "event": "order_created",\n  "amount": "99.9"\n}')
    const [adding, setAdding] = useState(false)

    const messages = useMemo<StreamMessage[]>(() => {
        if (Array.isArray(value.rawJson)) {
            return value.rawJson.map((item) => {
                const id = String(item.id ?? '')
                let ts = ''
                const ms = Number(id.split('-')[0])
                if (!isNaN(ms) && ms > 0) {
                    try {
                        ts = new Date(ms).toLocaleString()
                    } catch {}
                }
                return {
                    id,
                    timestampStr: ts,
                    fields: (item.values || item.Values || {}) as Record<string, any>,
                }
            })
        }

        // Fallback parse lines
        if (typeof value.value === 'string' && value.value.length > 0) {
            const blocks = value.value.split('\n---\n')
            const list: StreamMessage[] = []
            for (const b of blocks) {
                const lines = b.trim().split('\n')
                if (lines.length > 0 && lines[0]) {
                    const id = lines[0].trim()
                    let ts = ''
                    const ms = Number(id.split('-')[0])
                    if (!isNaN(ms) && ms > 0) {
                        try {
                            ts = new Date(ms).toLocaleString()
                        } catch {}
                    }
                    const fields: Record<string, any> = {}
                    if (lines.length > 1) {
                        const pairs = lines[1].split(' ')
                        for (const p of pairs) {
                            const [fk, fv] = p.split('=')
                            if (fk) fields[fk] = fv ?? ''
                        }
                    }
                    list.push({ id, timestampStr: ts, fields })
                }
            }
            return list
        }

        return []
    }, [value.rawJson, value.value])

    const filteredMessages = useMemo(() => {
        if (!searchText.trim()) return messages
        const query = searchText.toLowerCase().trim()
        return messages.filter((m) => {
            if (m.id.toLowerCase().includes(query)) return true
            for (const [k, v] of Object.entries(m.fields)) {
                if (k.toLowerCase().includes(query) || String(v).toLowerCase().includes(query)) {
                    return true
                }
            }
            return false
        })
    }, [messages, searchText])

    const handleAddEntry = async () => {
        let parsed: Record<string, any> = {}
        try {
            parsed = JSON.parse(fieldsText)
            if (typeof parsed !== 'object' || Array.isArray(parsed) || parsed === null) {
                throw new Error(t('viewers.stream.mustBeJsonObject'))
            }
        } catch {
            toast.warning(t('viewers.stream.jsonObjectWarn'))
            return
        }

        setAdding(true)
        try {
            // Build raw XADD command
            const parts: string[] = ['XADD', quoteRedisArg(selected), entryId || '*']
            for (const [k, v] of Object.entries(parsed)) {
                parts.push(quoteRedisArg(k), quoteRedisArg(String(v)))
            }
            const res = await API.redisRaw(session.id, parts.join(' '))
            if (res && res.result && String(res.result).startsWith('ERR')) {
                throw new Error(String(res.result))
            }
            toast.success(t('viewers.stream.msgAdded', { id: res.result || entryId }))
            setAddModalOpen(false)
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.stream.addFail', { error: e?.message || e }))
        } finally {
            setAdding(false)
        }
    }

    const handleDeleteEntry = async (msgId: string) => {
        try {
            await API.redisRaw(session.id, `XDEL ${quoteRedisArg(selected)} ${msgId}`)
            toast.success(t('viewers.stream.msgDeleted', { id: msgId }))
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.stream.deleteFail', { error: e?.message || e }))
        }
    }

    const pagedMessages = useMemo(() => {
        const start = (page - 1) * pageSize
        return filteredMessages.slice(start, start + pageSize)
    }, [filteredMessages, page, pageSize])

    return (
        <div className={s.viewerContainer}>
            <div className={s.viewerToolbar}>
                <div className={s.toolbarLeft}>
                    <Input
                        size="sm"
                        prefix={<Search size={12} style={{ color: 'var(--text-dim)' }} />}
                        placeholder={t('viewers.stream.searchPlaceholder')}
                        value={searchText}
                        onChange={(e) => setSearchText(e.target.value)}
                        allowClear
                        className={s.searchInput}
                    />
                    <span className={s.countBadge}>
                        {t('viewers.stream.latestMsgs', { count: messages.length })}
                        {searchText && t('viewers.stream.filteredMsgs', { count: filteredMessages.length })}
                    </span>
                </div>

                <div className={s.toolbarRight}>
                    <Button size="sm" variant="primary" icon={<Plus size={12} />} onClick={() => setAddModalOpen(true)}>
                        {t('viewers.stream.addMsgBtn')}
                    </Button>
                </div>
            </div>

            <div className={s.tableArea} style={{ padding: '8px 12px' }}>
                {filteredMessages.length === 0 ? (
                    <div className={s.emptyTip}>
                        <span>{t('viewers.stream.emptyStream')}</span>
                        <Button size="sm" variant="primary" icon={<Plus size={12} />} onClick={() => setAddModalOpen(true)}>
                            {t('viewers.stream.addFirstMsg')}
                        </Button>
                    </div>
                ) : (
                    pagedMessages.map((msg) => (
                        <div key={msg.id} className={s.streamCard}>
                            <div className={s.streamHead}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <span className={s.streamId}>{msg.id}</span>
                                    {msg.timestampStr && (
                                        <span style={{ fontSize: 11, color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 4 }}>
                                            <Clock size={11} /> {msg.timestampStr}
                                        </span>
                                    )}
                                </div>
                                <Inline gap={4}>
                                    <Tooltip content={t('viewers.stream.copyJsonTooltip')}>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            icon={<Copy size={12} />}
                                            onClick={async () => {
                                                if (await copyText(JSON.stringify(msg.fields, null, 2))) toast.success(t('viewers.stream.copiedJson'))
                                            }}
                                        />
                                    </Tooltip>
                                    <Popconfirm
                                        title={t('viewers.stream.deleteConfirm')}
                                        onConfirm={() => handleDeleteEntry(msg.id)}
                                        confirmText={t('viewers.common.delete')}
                                        cancelText={t('viewers.common.cancel')}
                                        danger
                                    >
                                        <Tooltip content={t('viewers.stream.deleteTooltip')}>
                                            <Button size="sm" variant="danger-ghost" icon={<Trash2 size={12} />} />
                                        </Tooltip>
                                    </Popconfirm>
                                </Inline>
                            </div>

                            <div className={s.streamFields}>
                                {Object.entries(msg.fields).map(([fk, fv]) => (
                                    <div key={fk} className={s.streamFieldRow}>
                                        <span className={s.streamFieldKey}>{fk}:</span>
                                        <span className={s.streamFieldValue}>{String(fv)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))
                )}
            </div>
            {filteredMessages.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '6px 12px', borderTop: '1px solid var(--border)' }}>
                    <Pagination
                        current={page}
                        pageSize={pageSize}
                        total={filteredMessages.length}
                        showSizeChanger
                        pageSizeOptions={[20, 50, 100]}
                        showTotal={(total) => t('viewers.common.totalRecords', { total })}
                        onChange={(p, ps) => {
                            setPage(p)
                            setPageSize(ps)
                        }}
                    />
                </div>
            )}

            {/* Add Entry Modal */}
            <Modal
                title={t('viewers.stream.addModalTitle')}
                open={addModalOpen}
                onOpenChange={setAddModalOpen}
                width={540}
                footer={
                    <>
                        <Button size="sm" onClick={() => setAddModalOpen(false)} disabled={adding}>
                            {t('viewers.common.cancel')}
                        </Button>
                        <Button size="sm" variant="primary" loading={adding} onClick={handleAddEntry}>
                            {t('viewers.stream.addSendBtn')}
                        </Button>
                    </>
                }
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16 }}>
                    <div>
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>{t('viewers.stream.msgIdLabel')}</div>
                        <Input value={entryId} onChange={(e) => setEntryId(e.target.value)} placeholder="*" />
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>{t('viewers.stream.msgFieldsLabel')}</div>
                        <CodeEditor
                            value={fieldsText}
                            onChange={setFieldsText}
                            lang="json"
                            height="180px"
                            bordered
                        />
                    </div>
                </div>
            </Modal>
        </div>
    )
}
