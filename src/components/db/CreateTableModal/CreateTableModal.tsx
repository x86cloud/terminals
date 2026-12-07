import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
    Plus,
    Trash2,
    ArrowUp,
    ArrowDown,
    ChevronDown,
    ChevronRight,
    Table2,
    Code2,
} from 'lucide-react'
import {
    Modal,
    Input,
    Select,
    Switch,
    Button,
    Alert,
    Inline,
    Segmented,
    Tooltip,
} from '@/components/ui'
import CodeEditor from '@/components/CodeEditor'
import { DbDialect } from '../types'
import {
    getDialectTypeCategories,
    isLengthSupported,
    getDefaultLength,
} from '../dialectTypes'
import {
    CreateTableColumn,
    getDefaultColumns,
    createEmptyColumn,
    buildColumnDefsSql,
    buildCreateTablePreviewSql,
} from './sqlBuilder'
import s from './CreateTableModal.module.less'

export interface CreateTableModalProps {
    open: boolean
    dialect: DbDialect
    title?: string
    schema?: string
    busy?: boolean
    errorMsg?: string
    initialTableName?: string
    onClose: () => void
    onConfirm: (tableName: string, defs: string) => Promise<void> | void
}

export default function CreateTableModal({
    open,
    dialect,
    title,
    schema,
    busy = false,
    errorMsg = '',
    initialTableName = '',
    onClose,
    onConfirm,
}: CreateTableModalProps) {
    const { t } = useTranslation(['db', 'common'])
    const [tableName, setTableName] = useState(initialTableName)
    const [mode, setMode] = useState<'table' | 'sql'>('table')
    const [columns, setColumns] = useState<CreateTableColumn[]>(() => getDefaultColumns(dialect))
    const [rawDefs, setRawDefs] = useState('')
    const [previewOpen, setPreviewOpen] = useState(false)
    const [localError, setLocalError] = useState('')

    useEffect(() => {
        if (open) {
            setTableName(initialTableName)
            setMode('table')
            setColumns(getDefaultColumns(dialect))
            setRawDefs('')
            setPreviewOpen(false)
            setLocalError('')
        }
    }, [open, dialect, initialTableName])

    const typeOptions = useMemo(() => {
        const categories = getDialectTypeCategories(dialect)
        return categories.map((cat) => ({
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
    }, [dialect])

    const generatedDefs = useMemo(() => buildColumnDefsSql(dialect, columns), [dialect, columns])
    const activeDefs = mode === 'table' ? generatedDefs : rawDefs.trim()
    const previewSql = useMemo(
        () => buildCreateTablePreviewSql(dialect, tableName, activeDefs, schema),
        [dialect, tableName, activeDefs, schema]
    )

    const updateCol = (idx: number, patch: Partial<CreateTableColumn>) => {
        setLocalError('')
        setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)))
    }

    const handleTypeChange = (idx: number, newBase: string) => {
        setLocalError('')
        setColumns((prev) =>
            prev.map((c, i) => {
                if (i !== idx) return c
                const supportsLen = isLengthSupported(dialect, newBase)
                const nextLen = supportsLen ? (c.length || getDefaultLength(dialect, newBase)) : ''
                return { ...c, baseType: newBase, length: nextLen }
            })
        )
    }

    const handleAddCol = () => {
        setLocalError('')
        setColumns((prev) => [...prev, createEmptyColumn(dialect)])
    }

    const handleRemoveCol = (idx: number) => {
        setLocalError('')
        setColumns((prev) => prev.filter((_, i) => i !== idx))
    }

    const handleMoveCol = (idx: number, dir: -1 | 1) => {
        const target = idx + dir
        if (target < 0 || target >= columns.length) return
        setColumns((prev) => {
            const next = [...prev]
            const [item] = next.splice(idx, 1)
            next.splice(target, 0, item)
            return next
        })
    }

    const handleModeChange = (nextMode: string) => {
        const m = nextMode as 'table' | 'sql'
        setLocalError('')
        if (m === 'sql' && mode === 'table') {
            setRawDefs(generatedDefs)
        }
        setMode(m)
    }

    const handleConfirm = async () => {
        const cleanName = tableName.trim()
        if (!cleanName) {
            setLocalError(t('db:createTable.errTableName'))
            return
        }

        if (mode === 'table') {
            const nonEmptyRows = columns.filter((c) => c.name.trim() || c.baseType.trim())
            if (nonEmptyRows.length === 0) {
                setLocalError(t('db:createTable.errNoCols'))
                return
            }
            const missingName = nonEmptyRows.some((c) => !c.name.trim())
            if (missingName) {
                setLocalError(t('db:createTable.errColName'))
                return
            }
            const seen = new Set<string>()
            for (const col of nonEmptyRows) {
                const key = col.name.trim().toLowerCase()
                if (seen.has(key)) {
                    setLocalError(t('db:createTable.errDupCol', { name: col.name.trim() }))
                    return
                }
                seen.add(key)
            }
            if (!generatedDefs) {
                setLocalError(t('db:createTable.errNoCols'))
                return
            }
            await onConfirm(cleanName, generatedDefs)
            return
        }

        if (!rawDefs.trim()) {
            setLocalError(t('db:createTable.errNoCols'))
            return
        }
        await onConfirm(cleanName, rawDefs.trim())
    }

    const displayMsg = localError || errorMsg
    const supportsComment = dialect === 'mysql'

    return (
        <Modal
            closable={false}
            open={open}
            title={title || t('db:objModal.createtable')}
            onOpenChange={(v) => {
                if (!v && !busy) onClose()
            }}
            width="min(1160px, 94vw)"
            footer={
                <Inline gap={8} justify="end">
                    <Button onClick={() => !busy && onClose()} disabled={busy}>
                        {t('common:cancel')}
                    </Button>
                    <Button
                        variant="primary"
                        loading={busy}
                        disabled={busy || !tableName.trim() || !activeDefs}
                        onClick={handleConfirm}
                    >
                        {t('common:confirm')}
                    </Button>
                </Inline>
            }
        >
            <div className={s.root}>
                {displayMsg && (
                    <Alert
                        variant={
                            displayMsg.includes('成功') || displayMsg.toLowerCase().includes('success')
                                ? 'success'
                                : 'error'
                        }
                        title={displayMsg}
                    />
                )}

                <div className={s.topBar}>
                    <div className={s.tableNameField}>
                        <label className={s.fieldLabel}>{t('db:objModal.tableName')}</label>
                        <Input
                            value={tableName}
                            onChange={(e) => {
                                setLocalError('')
                                setTableName(e.target.value)
                            }}
                            placeholder="users"
                        />
                    </div>

                    <Segmented
                        size="sm"
                        value={mode}
                        onValueChange={handleModeChange}
                        options={[
                            {
                                value: 'table',
                                label: (
                                    <Inline gap={4} align="center">
                                        <Table2 size={13} />
                                        <span>{t('db:createTable.modeTable')}</span>
                                    </Inline>
                                ),
                            },
                            {
                                value: 'sql',
                                label: (
                                    <Inline gap={4} align="center">
                                        <Code2 size={13} />
                                        <span>{t('db:createTable.modeSql')}</span>
                                    </Inline>
                                ),
                            },
                        ]}
                    />
                </div>

                {mode === 'table' ? (
                    <>
                        <div className={s.tableWrap}>
                            <table className={s.designTable}>
                                <thead>
                                    <tr>
                                        <th className={s.centerCell} style={{ width: 38 }}>#</th>
                                        <th style={{ minWidth: 125 }}>{t('db:dataTab.structure.colName')}</th>
                                        <th style={{ minWidth: 155 }}>{t('db:dataTab.structure.colType')}</th>
                                        <th style={{ width: 80 }}>{t('db:dataTab.structure.colLength')}</th>
                                        <th className={s.centerCell} style={{ width: 60 }}>{t('db:dataTab.structure.colNullable')}</th>
                                        <th className={s.centerCell} style={{ width: 52 }}>{t('db:dataTab.structure.colPk')}</th>
                                        <th className={s.centerCell} style={{ width: 54 }}>{t('db:createTable.colAutoInc')}</th>
                                        <th style={{ minWidth: 105 }}>{t('db:dataTab.structure.colDefault')}</th>
                                        {supportsComment && (
                                            <th style={{ minWidth: 115 }}>{t('db:dataTab.structure.colComment')}</th>
                                        )}
                                        <th className={s.centerCell} style={{ width: 84 }}>{t('db:dataTab.structure.colAction')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {columns.map((col, idx) => {
                                        const supportsLen = isLengthSupported(dialect, col.baseType)
                                        return (
                                            <tr key={col.id}>
                                                <td className={`${s.centerCell} ${s.rowIdx}`}>{idx + 1}</td>
                                                <td>
                                                    <Input
                                                        size="sm"
                                                        value={col.name}
                                                        placeholder={t('db:dataTab.structure.colNamePlaceholder')}
                                                        onChange={(e) => updateCol(idx, { name: e.target.value })}
                                                    />
                                                </td>
                                                <td>
                                                    <Select
                                                        size="sm"
                                                        searchable
                                                        style={{ width: '100%' }}
                                                        options={typeOptions}
                                                        value={col.baseType}
                                                        placeholder={t('db:dataTab.structure.colTypePlaceholder')}
                                                        onValueChange={(val) => handleTypeChange(idx, val)}
                                                    />
                                                </td>
                                                <td>
                                                    <Input
                                                        size="sm"
                                                        disabled={!supportsLen}
                                                        value={supportsLen ? col.length : ''}
                                                        placeholder={supportsLen ? '255' : '-'}
                                                        onChange={(e) => updateCol(idx, { length: e.target.value })}
                                                    />
                                                </td>
                                                <td className={s.centerCell}>
                                                    <Switch
                                                        size="sm"
                                                        checked={col.nullable && !col.primaryKey}
                                                        disabled={col.primaryKey}
                                                        onCheckedChange={(checked) => updateCol(idx, { nullable: checked })}
                                                    />
                                                </td>
                                                <td className={s.centerCell}>
                                                    <Switch
                                                        size="sm"
                                                        checked={col.primaryKey}
                                                        onCheckedChange={(checked) =>
                                                            updateCol(idx, {
                                                                primaryKey: checked,
                                                                nullable: checked ? false : col.nullable,
                                                            })
                                                        }
                                                    />
                                                </td>
                                                <td className={s.centerCell}>
                                                    <Switch
                                                        size="sm"
                                                        checked={col.autoIncrement}
                                                        onCheckedChange={(checked) =>
                                                            updateCol(idx, {
                                                                autoIncrement: checked,
                                                                defaultVal: checked ? '' : col.defaultVal,
                                                            })
                                                        }
                                                    />
                                                </td>
                                                <td>
                                                    <Input
                                                        size="sm"
                                                        disabled={col.autoIncrement}
                                                        value={col.autoIncrement ? '' : col.defaultVal}
                                                        placeholder={col.autoIncrement ? '-' : t('db:createTable.defaultPlaceholder')}
                                                        onChange={(e) => updateCol(idx, { defaultVal: e.target.value })}
                                                    />
                                                </td>
                                                {supportsComment && (
                                                    <td>
                                                        <Input
                                                            size="sm"
                                                            value={col.comment}
                                                            placeholder={t('db:createTable.commentPlaceholder')}
                                                            onChange={(e) => updateCol(idx, { comment: e.target.value })}
                                                        />
                                                    </td>
                                                )}
                                                <td className={s.centerCell}>
                                                    <div className={s.actionGroup}>
                                                        <Tooltip content={t('db:createTable.moveUp')}>
                                                            <button
                                                                type="button"
                                                                className={s.iconBtn}
                                                                disabled={idx === 0}
                                                                onClick={() => handleMoveCol(idx, -1)}
                                                            >
                                                                <ArrowUp size={13} />
                                                            </button>
                                                        </Tooltip>
                                                        <Tooltip content={t('db:createTable.moveDown')}>
                                                            <button
                                                                type="button"
                                                                className={s.iconBtn}
                                                                disabled={idx === columns.length - 1}
                                                                onClick={() => handleMoveCol(idx, 1)}
                                                            >
                                                                <ArrowDown size={13} />
                                                            </button>
                                                        </Tooltip>
                                                        <Tooltip content={t('db:createTable.deleteCol')}>
                                                            <button
                                                                type="button"
                                                                className={`${s.iconBtn} ${s.dangerIconBtn}`}
                                                                disabled={columns.length <= 1}
                                                                onClick={() => handleRemoveCol(idx)}
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </Tooltip>
                                                    </div>
                                                </td>
                                            </tr>
                                        )
                                    })}
                                </tbody>
                            </table>
                        </div>

                        <div className={s.toolbar}>
                            <Button size="sm" icon={<Plus size={14} />} onClick={handleAddCol}>
                                {t('db:createTable.addCol')}
                            </Button>
                            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                                {t('db:createTable.colCount', { count: columns.length })}
                            </span>
                        </div>

                        <div className={s.previewBox}>
                            <button
                                type="button"
                                className={s.previewToggle}
                                onClick={() => setPreviewOpen((v) => !v)}
                            >
                                {previewOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                <span>{t('db:createTable.sqlPreview')}</span>
                            </button>
                            {previewOpen && (
                                <div className={s.previewBody}>
                                    <CodeEditor
                                        value={previewSql}
                                        onChange={() => {}}
                                        lang="sql"
                                        readOnly
                                        height="130px"
                                        minHeight="90px"
                                        lineNumbers={false}
                                    />
                                </div>
                            )}
                        </div>
                    </>
                ) : (
                    <div>
                        <label className={s.fieldLabel}>{t('db:objModal.colDef')}</label>
                        <div className={s.rawEditorWrap}>
                            <CodeEditor
                                value={rawDefs}
                                onChange={(v) => {
                                    setLocalError('')
                                    setRawDefs(v)
                                }}
                                lang="sql"
                                height="300px"
                                minHeight="200px"
                                lineNumbers={true}
                            />
                        </div>
                    </div>
                )}
            </div>
        </Modal>
    )
}
