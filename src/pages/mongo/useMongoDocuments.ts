import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { errorMessage } from '@/utils'
import { MongoCollectionStats, MongoFindResult, MongoQuerySpec } from '@/types'
import { ColumnFilterState } from '@/components/ColumnFilterPopover'
import { ConfirmState } from '@/components/Modal'

export interface ParsedMongoRow extends Record<string, any> {
    __idx: number
    __raw: string
    __pretty: string
    __idStr: string
}

const DEFAULT_LIMIT = 50
const EMPTY_CONFIRM: ConfirmState = { open: false, title: '', message: '' }

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function extractDocIdFilter(raw?: string, fallbackId?: any): string | null {
    if (fallbackId !== undefined) {
        return JSON.stringify({ _id: fallbackId })
    }
    if (!raw) return null
    try {
        const obj = JSON.parse(raw)
        if (obj && typeof obj === 'object' && obj._id !== undefined) {
            return JSON.stringify({ _id: obj._id })
        }
    } catch {
        return null
    }
    return null
}

export function useMongoDocuments(
    id: string,
    db: string,
    collection: string,
    initialSubTab: 'documents' | 'indexes' | 'schema' | 'stream'
) {
    const { t } = useTranslation(['db', 'common'])

    const [subTab, setSubTab] = useState<'documents' | 'indexes' | 'schema' | 'stream'>(initialSubTab)
    const [viewMode, setViewMode] = useState<'table' | 'json'>('table')

    useEffect(() => {
        setSubTab(initialSubTab)
    }, [initialSubTab])

    const [docs, setDocs] = useState<string[]>([])
    const [total, setTotal] = useState(0)
    const [duration, setDuration] = useState(0)
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(DEFAULT_LIMIT)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [selectedIdx, setSelectedIdx] = useState<number | null>(null)

    const [colWidths, setColWidths] = useState<Record<string, number>>({})
    const [filters, setFilters] = useState<Record<string, ColumnFilterState>>({})

    const [showBuilder, setShowBuilder] = useState(false)
    const [filterText, setFilterText] = useState('{}')
    const [projectionText, setProjectionText] = useState('')
    const [sortText, setSortText] = useState('{}')
    const runQueryReqIdRef = useRef(0)

    const [editOpen, setEditOpen] = useState<{ mode: 'insert' | 'update' | 'replace'; raw?: string } | null>(null)
    const [editorText, setEditorText] = useState('')
    const [editorBusy, setEditorBusy] = useState(false)
    const [editorError, setEditorError] = useState('')

    const [cellModal, setCellModal] = useState<{
        open: boolean
        colKey: string
        docId: any
        rawRow: any
        text: string
    } | null>(null)
    const [cellModalBusy, setCellModalBusy] = useState(false)
    const [cellModalError, setCellModalError] = useState('')

    const [ioExportOpen, setIoExportOpen] = useState(false)
    const [statsModalOpen, setStatsModalOpen] = useState(false)
    const [stats, setStats] = useState<MongoCollectionStats | null>(null)
    const [statsBusy, setStatsBusy] = useState(false)
    const [confirm, setConfirm] = useState<ConfirmState>(EMPTY_CONFIRM)

    const buildMongoFilterFromColumnFilters = useCallback((): Record<string, any> => {
        const conds: Record<string, any> = {}
        const entries = Object.entries(filters)
        if (!entries.length) return conds

        for (const [col, filter] of entries) {
            if (!filter) continue
            const val = filter.value?.trim() ?? ''
            switch (filter.op) {
                case 'equals':
                    if (val === 'true') conds[col] = true
                    else if (val === 'false') conds[col] = false
                    else if (val !== '' && !isNaN(Number(val))) conds[col] = { $in: [val, Number(val)] }
                    else conds[col] = val
                    break
                case 'not_equals':
                    conds[col] = { $ne: val !== '' && !isNaN(Number(val)) ? Number(val) : val }
                    break
                case 'contains':
                    conds[col] = { $regex: escapeRegex(val), $options: 'i' }
                    break
                case 'not_contains':
                    conds[col] = { $not: { $regex: escapeRegex(val), $options: 'i' } }
                    break
                case 'starts_with':
                    conds[col] = { $regex: `^${escapeRegex(val)}`, $options: 'i' }
                    break
                case 'ends_with':
                    conds[col] = { $regex: `${escapeRegex(val)}$`, $options: 'i' }
                    break
                case 'gt':
                    conds[col] = { $gt: isNaN(Number(val)) ? val : Number(val) }
                    break
                case 'gte':
                    conds[col] = { $gte: isNaN(Number(val)) ? val : Number(val) }
                    break
                case 'lt':
                    conds[col] = { $lt: isNaN(Number(val)) ? val : Number(val) }
                    break
                case 'lte':
                    conds[col] = { $lte: isNaN(Number(val)) ? val : Number(val) }
                    break
                case 'is_null':
                    conds[col] = null
                    break
                case 'is_not_null':
                    conds[col] = { $ne: null }
                    break
                default:
                    break
            }
        }
        return conds
    }, [filters])

    const combinedFilterJSON = useMemo(() => {
        const colConds = buildMongoFilterFromColumnFilters()
        let baseObj: Record<string, any> = {}
        try {
            if (filterText.trim() && filterText.trim() !== '{}') {
                baseObj = JSON.parse(filterText)
            }
        } catch {
            baseObj = {}
        }

        const hasColConds = Object.keys(colConds).length > 0
        const hasBaseConds = Object.keys(baseObj).length > 0

        if (hasColConds && hasBaseConds) return JSON.stringify({ $and: [baseObj, colConds] })
        if (hasColConds) return JSON.stringify(colConds)
        return filterText.trim() || '{}'
    }, [buildMongoFilterFromColumnFilters, filterText])

    const runQuery = useCallback(
        async (targetPage = 1, currentLimit = pageSize) => {
            if (!collection || !db) return
            const reqId = ++runQueryReqIdRef.current
            setBusy(true)
            setError('')
            try {
                const spec: MongoQuerySpec = {
                    database: db,
                    collection,
                    filter: combinedFilterJSON,
                    projection: projectionText.trim() || '',
                    sort: sortText.trim() || '',
                    limit: currentLimit,
                    skip: (targetPage - 1) * currentLimit,
                    hint: '',
                    collation: '',
                }
                const res: MongoFindResult = await API.mongoFind(id, spec)
                if (reqId !== runQueryReqIdRef.current) return
                setDocs(res.documents || [])
                setTotal(res.total ?? 0)
                setDuration(res.durationMs ?? 0)
                setPage(targetPage)
            } catch (e) {
                if (reqId !== runQueryReqIdRef.current) return
                setError(errorMessage(e))
            } finally {
                if (reqId === runQueryReqIdRef.current) setBusy(false)
            }
        },
        [collection, combinedFilterJSON, db, id, pageSize, projectionText, sortText]
    )

    useEffect(() => {
        if (!collection || !db) return
        const timer = setTimeout(() => {
            void runQuery(1, pageSize)
        }, 300)
        return () => {
            clearTimeout(timer)
            runQueryReqIdRef.current++
        }
    }, [collection, combinedFilterJSON, db, id, pageSize, projectionText, runQuery, sortText])

    const parsedRows = useMemo((): ParsedMongoRow[] => {
        return docs.map((raw, idx) => {
            let obj: Record<string, any> = {}
            let pretty = raw
            try {
                obj = JSON.parse(raw)
                pretty = JSON.stringify(obj, null, 2)
            } catch {
                obj = { _raw: raw }
            }
            let idStr = `#${idx + 1}`
            if (obj._id !== undefined) {
                try {
                    idStr = JSON.stringify(obj._id)
                } catch {
                    idStr = String(obj._id)
                }
            }
            return { ...obj, __idx: idx, __raw: raw, __pretty: pretty, __idStr: idStr }
        })
    }, [docs])

    const dynamicColumns = useMemo(() => {
        const keySet = new Set<string>()
        parsedRows.forEach((row) => {
            Object.keys(row).forEach((k) => {
                if (k !== '__idx' && k !== '__raw' && k !== '__pretty' && k !== '__idStr') keySet.add(k)
            })
        })
        const keys = Array.from(keySet)
        const idIdx = keys.indexOf('_id')
        if (idIdx > -1) {
            keys.splice(idIdx, 1)
            keys.unshift('_id')
        } else if (keys.length === 0) {
            keys.unshift('_id')
        }
        return keys
    }, [parsedRows])

    const handleSaveCellModal = async () => {
        if (!cellModal) return
        setCellModalBusy(true)
        setCellModalError('')
        try {
            let parsedVal: any
            try {
                parsedVal = JSON.parse(cellModal.text)
            } catch (err: any) {
                setCellModalError(
                    t('mongo.data.actions.jsonParseFail', {
                        error: err?.message || 'Syntax Error',
                        defaultValue: `JSON 语法解析失败: ${err?.message || '请检查语法格式'}`,
                    })
                )
                setCellModalBusy(false)
                return
            }

            const filterSpec = extractDocIdFilter(cellModal.rawRow?.__raw, cellModal.docId)
            if (!filterSpec) {
                setCellModalError(
                    t('mongo.data.actions.missingDocId', {
                        defaultValue: '文档缺少 _id 字段，无法安全执行单文档更新',
                    })
                )
                setCellModalBusy(false)
                return
            }

            const updateSpec = JSON.stringify({ $set: { [cellModal.colKey]: parsedVal } })
            const res = await API.mongoUpdateOne(id, db, collection, filterSpec, updateSpec, false)
            const matched = res.matchedCount ?? res.matched ?? 0
            const modified = res.modifiedCount ?? res.modified ?? 0
            toast.success(
                t('mongo.data.actions.updatedField', {
                    col: cellModal.colKey,
                    matched,
                    modified,
                    defaultValue: `已更新字段 ${cellModal.colKey}（匹配 ${matched} 条，更新 ${modified} 条）`,
                })
            )
            setCellModal(null)
            void runQuery(page, pageSize)
        } catch (e) {
            setCellModalError(errorMessage(e))
        } finally {
            setCellModalBusy(false)
        }
    }

    const deleteDoc = useCallback((raw: string) => {
        const filterSpec = extractDocIdFilter(raw)
        if (!filterSpec) {
            toast.error(
                t('mongo.data.actions.missingDocIdDelete', {
                    defaultValue: '文档缺少 _id 字段，无法安全执行单文档删除',
                })
            )
            return
        }
        let idStr = ''
        try {
            idStr = JSON.stringify(JSON.parse(filterSpec)._id)
        } catch {
            idStr = filterSpec
        }
        setConfirm({
            open: true,
            title: t('mongo.data.actions.deleteDocTitle', '删除文档'),
            message: t('mongo.data.actions.deleteDocConfirmId', { id: idStr, defaultValue: `确定要删除 _id 为 ${idStr} 的文档吗？` }),
            danger: true,
            onConfirm: async () => {
                setConfirm(EMPTY_CONFIRM)
                try {
                    const deletedCount = await API.mongoDeleteOne(id, db, collection, filterSpec)
                    toast.success(t('mongo.data.actions.deletedCount', { count: deletedCount, defaultValue: `已删除 ${deletedCount} 条文档` }))
                    void runQuery(page, pageSize)
                } catch (e) {
                    toast.error(errorMessage(e))
                }
            },
        })
    }, [collection, db, id, page, pageSize, runQuery, t])

    const openInsert = () => {
        setEditorText('{\n  \n}')
        setEditorError('')
        setEditOpen({ mode: 'insert' })
    }

    const openUpdate = useCallback((raw: string) => {
        try {
            const obj = JSON.parse(raw)
            delete obj._id
            setEditorText(JSON.stringify({ $set: obj }, null, 2))
        } catch {
            setEditorText('{\n  "$set": {}\n}')
        }
        setEditorError('')
        setEditOpen({ mode: 'update', raw })
    }, [])

    const openReplace = useCallback((raw: string) => {
        try {
            const obj = JSON.parse(raw)
            delete obj._id
            setEditorText(JSON.stringify(obj, null, 2))
        } catch {
            setEditorText(raw)
        }
        setEditorError('')
        setEditOpen({ mode: 'replace', raw })
    }, [])

    const handleSaveDocModal = async () => {
        setEditorBusy(true)
        setEditorError('')
        try {
            if (editOpen?.mode === 'insert') {
                await API.mongoInsertOne(id, db, collection, editorText)
                toast.success(t('mongo.data.actions.insertSuccess', '文档插入成功'))
            } else if (editOpen?.mode === 'update' || editOpen?.mode === 'replace') {
                const filterSpec = extractDocIdFilter(editOpen.raw)
                if (!filterSpec) {
                    setEditorError(
                        t('mongo.data.actions.missingDocId', {
                            defaultValue: '文档缺少 _id 字段，无法安全执行单文档更新/替换',
                        })
                    )
                    setEditorBusy(false)
                    return
                }
                if (editOpen.mode === 'update') {
                    const res = await API.mongoUpdateOne(id, db, collection, filterSpec, editorText, false)
                    const matched = res.matchedCount ?? res.matched ?? 0
                    toast.success(t('mongo.data.actions.updateSuccess', { matched, defaultValue: `已更新文档（匹配 ${matched} 条）` }))
                } else {
                    const res = await API.mongoReplaceOne(id, db, collection, filterSpec, editorText, false)
                    const matched = res.matchedCount ?? res.matched ?? 0
                    toast.success(t('mongo.data.actions.replaceSuccess', { matched, defaultValue: `已替换文档（匹配 ${matched} 条）` }))
                }
            }
            setEditOpen(null)
            void runQuery(page, pageSize)
        } catch (e) {
            setEditorError(errorMessage(e))
        } finally {
            setEditorBusy(false)
        }
    }

    const truncateCollection = () => {
        setConfirm({
            open: true,
            title: t('mongo.data.actions.truncateTitle', '清空集合'),
            danger: true,
            message: t('mongo.data.actions.truncateConfirm', { coll: collection, defaultValue: `确定要清空集合 ${collection} 的全部文档吗？此操作不可逆！` }),
            onConfirm: async () => {
                setConfirm(EMPTY_CONFIRM)
                try {
                    const count = await API.mongoDeleteMany(id, db, collection, '{}')
                    toast.success(t('mongo.data.actions.truncatedCount', { count, defaultValue: `已清空 ${count} 条文档` }))
                    void runQuery(1, pageSize)
                } catch (e) {
                    toast.error(errorMessage(e))
                }
            },
        })
    }

    const openStats = async () => {
        setStatsBusy(true)
        setStatsModalOpen(true)
        try {
            const st = await API.mongoCollectionStats(id, db, collection)
            setStats(st)
        } catch (e) {
            toast.error(errorMessage(e))
            setStats(null)
        } finally {
            setStatsBusy(false)
        }
    }

    return {
        subTab, setSubTab, viewMode, setViewMode,
        docs, total, duration, page, pageSize, setPageSize, busy, error,
        selectedIdx, setSelectedIdx, colWidths, setColWidths, filters, setFilters,
        showBuilder, setShowBuilder, filterText, setFilterText,
        projectionText, setProjectionText, sortText, setSortText,
        combinedFilterJSON, runQuery, parsedRows, dynamicColumns,
        editOpen, setEditOpen, editorText, setEditorText, editorBusy, editorError,
        cellModal, setCellModal, cellModalBusy, cellModalError, setCellModalError,
        ioExportOpen, setIoExportOpen, statsModalOpen, setStatsModalOpen, stats, statsBusy,
        confirm, setConfirm, emptyConfirm: EMPTY_CONFIRM,
        handleSaveCellModal, deleteDoc, openInsert, openUpdate, openReplace,
        handleSaveDocModal, truncateCollection, openStats,
    }
}
