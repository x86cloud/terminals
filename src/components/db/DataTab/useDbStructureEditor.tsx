import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { App } from 'antd'
import { DbAdapter, DbTableStructure, DbColumnMeta, AlterTablePlan } from '../types'
import {
    getDialectTypeCategories,
    splitDataType,
    combineDataType,
    isLengthSupported,
    getDefaultLength,
} from '../dialectTypes'

interface UseDbStructureEditorParams {
    adapter: DbAdapter
    structure: DbTableStructure | null
    viewMode: string
    page: number
    pageSize: number
    activeWhere: string
    loadStructure: () => Promise<void>
    loadDDL: () => Promise<void>
    loadData: (page?: number, pageSize?: number, where?: string) => Promise<void>
}

export function useDbStructureEditor({
    adapter,
    structure,
    viewMode,
    page,
    pageSize,
    activeWhere,
    loadStructure,
    loadDDL,
    loadData,
}: UseDbStructureEditorParams) {
    const { t } = useTranslation(['db', 'common'])
    const { message } = App.useApp()

    const [origCols, setOrigCols] = useState<DbColumnMeta[]>([])
    const [structCols, setStructCols] = useState<DbColumnMeta[]>([])
    const [alterModalOpen, setAlterModalOpen] = useState(false)
    const [alterPlan, setAlterPlan] = useState<AlterTablePlan | null>(null)
    const [alterLoading, setAlterLoading] = useState(false)

    useEffect(() => {
        if (structure?.columns) {
            const cols = structure.columns.map((c) => ({
                ...c,
                origName: c.origName || c.name,
            }))
            setOrigCols(cols)
            setStructCols(cols.map((c) => ({ ...c })))
        }
    }, [structure])

    const allTypeOptions = useMemo(() => {
        const standardCats = getDialectTypeCategories(adapter.dialect)
        const standardSet = new Set<string>()
        standardCats.forEach((cat) => cat.options.forEach((o) => standardSet.add(o.value.toLowerCase())))

        const customTypes = new Set<string>()
        structCols.forEach((c) => {
            const { baseType } = splitDataType(c.dataType || '')
            if (baseType && !standardSet.has(baseType.toLowerCase())) {
                customTypes.add(baseType)
            }
        })

        const options = standardCats.map((cat) => ({
            label: (
                <span style={{ fontWeight: 600, fontSize: 11, color: 'var(--accent, #1677ff)' }}>
                    {cat.label}
                </span>
            ),
            options: cat.options.map((opt) => ({
                value: opt.value,
                label: (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{opt.label}</span>
                        {opt.desc && (
                            <span style={{ fontSize: 11, color: 'var(--text-dim, #888)', marginLeft: 8 }}>
                                {opt.desc}
                            </span>
                        )}
                    </div>
                ),
            })),
        }))

        if (customTypes.size > 0) {
            options.push({
                label: (
                    <span style={{ fontWeight: 600, fontSize: 11, color: '#fa8c16' }}>
                        {t('db:dataTab.structure.customTypeGroup')}
                    </span>
                ),
                options: Array.from(customTypes).map((ct) => ({
                    value: ct,
                    label: (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{ct}</span>
                            <span style={{ fontSize: 11, color: 'var(--text-dim, #888)', marginLeft: 8 }}>
                                {t('db:dataTab.structure.existingColTypes')}
                            </span>
                        </div>
                    ),
                })),
            })
        }

        return options
    }, [adapter.dialect, structCols, t])

    const handleStructColChange = useCallback((index: number, patch: Partial<DbColumnMeta>) => {
        setStructCols((prev) => {
            const next = [...prev]
            next[index] = { ...next[index], ...patch }
            return next
        })
    }, [])

    const handleBaseTypeChange = useCallback(
        (idx: number, newBase: string) => {
            const { length: curLen } = splitDataType(structCols[idx]?.dataType || '')
            const supportsLen = isLengthSupported(adapter.dialect, newBase)
            const targetLen = supportsLen ? curLen || getDefaultLength(adapter.dialect, newBase) : ''
            handleStructColChange(idx, { dataType: combineDataType(newBase, targetLen) })
        },
        [structCols, adapter.dialect, handleStructColChange]
    )

    const handleLengthChange = useCallback(
        (idx: number, newLen: string) => {
            const { baseType } = splitDataType(structCols[idx]?.dataType || '')
            handleStructColChange(idx, { dataType: combineDataType(baseType, newLen) })
        },
        [structCols, handleStructColChange]
    )

    const structDirtyState = useMemo(() => {
        const origMap = new Map<string, DbColumnMeta>()
        origCols.forEach((c) => origMap.set(c.name, c))

        const currentOrigNames = new Set<string>()
        structCols.forEach((c) => {
            if (c.origName) currentOrigNames.add(c.origName)
        })

        const droppedCount = origCols.filter((c) => !currentOrigNames.has(c.name)).length
        let modifiedCount = 0
        let newCount = 0

        for (const col of structCols) {
            if (col.isNew || !col.origName || !origMap.has(col.origName)) {
                newCount++
            } else {
                const orig = origMap.get(col.origName)!
                const isChanged =
                    col.name !== orig.name ||
                    col.dataType !== orig.dataType ||
                    col.isNullable !== orig.isNullable ||
                    (col.defaultVal || '') !== (orig.defaultVal || '') ||
                    (col.comment || '') !== (orig.comment || '')
                if (isChanged) modifiedCount++
            }
        }

        const totalDirty = droppedCount + newCount + modifiedCount
        return { isDirty: totalDirty > 0, totalDirty, droppedCount, newCount, modifiedCount, origMap }
    }, [structCols, origCols])

    const handleAddStructCol = useCallback(() => {
        const defaultType = adapter.dialect === 'sqlite' ? 'TEXT' : 'varchar(255)'
        const existingNames = new Set(structCols.map((c) => c.name.toLowerCase()))
        let colIdx = structCols.length + 1
        while (existingNames.has(`new_column_${colIdx}`)) colIdx++
        const newCol: DbColumnMeta = {
            name: `new_column_${colIdx}`,
            dataType: defaultType,
            isNullable: true,
            defaultVal: '',
            comment: '',
            isPrimaryKey: false,
            isForeignKey: false,
            isNew: true,
        }
        setStructCols((prev) => [...prev, newCol])
    }, [adapter.dialect, structCols])

    const handleDropStructCol = useCallback((index: number) => {
        setStructCols((prev) => prev.filter((_, i) => i !== index))
    }, [])

    const handleDiscardStructChanges = useCallback(() => {
        setStructCols(origCols.map((c) => ({ ...c })))
    }, [origCols])

    const handleSaveStructChanges = useCallback(async () => {
        if (!structDirtyState.isDirty) return
        if (!adapter.generateAlterTableSql) {
            message.error(t('db:dataTab.unsupportedAlter'))
            return
        }

        const names = structCols.map((c) => c.name.trim())
        if (names.some((n) => !n)) {
            message.warning(t('db:dataTab.emptyColName'))
            return
        }
        const nameSet = new Set<string>()
        for (const n of names) {
            if (nameSet.has(n.toLowerCase())) {
                message.warning(t('db:dataTab.duplicateColName', { name: n }))
                return
            }
            nameSet.add(n.toLowerCase())
        }

        try {
            const plan = await adapter.generateAlterTableSql(structCols, origCols)
            if (!plan.sqls || plan.sqls.length === 0) return
            setAlterPlan(plan)
            setAlterModalOpen(true)
        } catch (e: any) {
            message.error(t('db:dataTab.generateSqlFail', { msg: e.message || e }))
        }
    }, [structDirtyState.isDirty, adapter, structCols, origCols, message, t])

    const handleExecuteAlterTable = useCallback(async () => {
        if (!alterPlan || !adapter.executeAlterTable) return
        setAlterLoading(true)
        try {
            await adapter.executeAlterTable(alterPlan.sqls)
            message.success(t('db:dataTab.alterSuccess'))
            setAlterModalOpen(false)
            setAlterPlan(null)
            await Promise.all([loadStructure(), loadDDL()])
            if (viewMode === 'data') void loadData(page, pageSize, activeWhere)
        } catch (e: any) {
            message.error(t('db:dataTab.alterFail', { msg: e.message || e }))
        } finally {
            setAlterLoading(false)
        }
    }, [alterPlan, adapter, loadStructure, loadDDL, viewMode, loadData, page, pageSize, activeWhere, message, t])

    return {
        structCols,
        alterModalOpen,
        setAlterModalOpen,
        alterPlan,
        alterLoading,
        allTypeOptions,
        structDirtyState,
        handleStructColChange,
        handleBaseTypeChange,
        handleLengthChange,
        handleAddStructCol,
        handleDropStructCol,
        handleDiscardStructChanges,
        handleSaveStructChanges,
        handleExecuteAlterTable,
    }
}
