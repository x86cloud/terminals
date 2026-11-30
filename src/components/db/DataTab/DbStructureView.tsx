import { useTranslation } from 'react-i18next'
import { Button, Input, Select, Switch, Popconfirm } from 'antd'
import { Trash2 } from 'lucide-react'
import { DbDialect, DbColumnMeta, AlterTablePlan } from '../types'
import { splitDataType, isLengthSupported } from '../dialectTypes'
import AlterTableModal from './AlterTableModal'
import s from './DbDataTab.module.less'

interface DbStructureViewProps {
    dialect: DbDialect
    tableName: string
    structCols: DbColumnMeta[]
    allTypeOptions: any[]
    structDirtyState: {
        origMap: Map<string, DbColumnMeta>
    }
    alterModalOpen: boolean
    alterPlan: AlterTablePlan | null
    alterLoading: boolean
    onColChange: (index: number, patch: Partial<DbColumnMeta>) => void
    onBaseTypeChange: (index: number, newBase: string) => void
    onLengthChange: (index: number, newLen: string) => void
    onDropCol: (index: number) => void
    onExecuteAlter: () => Promise<void>
    onCancelAlter: () => void
}

export default function DbStructureView({
    dialect,
    tableName,
    structCols,
    allTypeOptions,
    structDirtyState,
    alterModalOpen,
    alterPlan,
    alterLoading,
    onColChange,
    onBaseTypeChange,
    onLengthChange,
    onDropCol,
    onExecuteAlter,
    onCancelAlter,
}: DbStructureViewProps) {
    const { t } = useTranslation(['db', 'common'])

    return (
        <>
            <div className={s.dbTableScroll}>
                <table className={s.dbTable}>
                    <thead>
                        <tr>
                            <th style={{ width: 44, textAlign: 'center' }}>#</th>
                            <th style={{ minWidth: 150 }}>{t('db:dataTab.structure.colName')}</th>
                            <th style={{ minWidth: 170 }}>{t('db:dataTab.structure.colType')}</th>
                            <th style={{ width: 110 }}>{t('db:dataTab.structure.colLength')}</th>
                            <th style={{ width: 100, textAlign: 'center' }}>{t('db:dataTab.structure.colNullable')}</th>
                            <th style={{ minWidth: 130 }}>{t('db:dataTab.structure.colDefault')}</th>
                            <th style={{ width: 55, textAlign: 'center' }}>{t('db:dataTab.structure.colPk')}</th>
                            <th style={{ width: 55, textAlign: 'center' }}>{t('db:dataTab.structure.colFk')}</th>
                            <th style={{ minWidth: 150 }}>{t('db:dataTab.structure.colComment')}</th>
                            <th style={{ width: 55, textAlign: 'center' }}>{t('db:dataTab.structure.colAction')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {structCols.map((col, idx) => {
                            const orig = col.origName ? structDirtyState.origMap.get(col.origName) : undefined
                            const isNew = col.isNew || !col.origName || !orig
                            const isRenamed = Boolean(orig && col.name !== orig.name)
                            const isTypeChanged = Boolean(orig && col.dataType !== orig.dataType)
                            const isNullChanged = Boolean(orig && col.isNullable !== orig.isNullable)
                            const isDefChanged = Boolean(orig && (col.defaultVal || '') !== (orig.defaultVal || ''))
                            const isCommentChanged = Boolean(orig && (col.comment || '') !== (orig.comment || ''))
                            const isModified = Boolean(
                                orig && (isRenamed || isTypeChanged || isNullChanged || isDefChanged || isCommentChanged)
                            )
                            const rowClass = isNew ? s.structRowNew : isModified ? s.structRowModified : ''

                            const { baseType, length } = splitDataType(col.dataType || '')
                            const origSplit = orig ? splitDataType(orig.dataType || '') : undefined
                            const supportsLen = isLengthSupported(dialect, baseType)
                            const isBaseTypeChanged = Boolean(origSplit && baseType.toLowerCase() !== origSplit.baseType.toLowerCase())
                            const isLengthChanged = Boolean(origSplit && supportsLen && length !== origSplit.length)

                            return (
                                <tr key={col.origName || `col_${idx}`} className={rowClass}>
                                    <td style={{ textAlign: 'center', color: 'var(--text-faint)' }}>
                                        {isNew ? (
                                            <span className={s.structNewBadge} title={t('db:dataTab.structure.newColBadge')} />
                                        ) : isModified ? (
                                            <span className={s.structModifiedBadge} title={t('db:dataTab.structure.modifiedColBadge')} />
                                        ) : null}
                                        {idx + 1}
                                    </td>
                                    <td>
                                        <Input
                                            size="small"
                                            variant="borderless"
                                            className={s.structColInput}
                                            value={col.name}
                                            status={isRenamed ? 'warning' : undefined}
                                            placeholder={t('db:dataTab.structure.colNamePlaceholder')}
                                            onChange={(e) => onColChange(idx, { name: e.target.value })}
                                        />
                                    </td>
                                    <td>
                                        <Select
                                            variant="borderless"
                                            size="small"
                                            showSearch={{
                                                filterOption: (input: string, option?: any) => {
                                                    if (!option) return false
                                                    const valMatch = option.value
                                                        ? String(option.value).toLowerCase().includes(input.toLowerCase())
                                                        : false
                                                    const labelMatch =
                                                        typeof option.label === 'string'
                                                            ? option.label.toLowerCase().includes(input.toLowerCase())
                                                            : false
                                                    return valMatch || labelMatch
                                                },
                                            }}
                                            style={{ width: '100%' }}
                                            className={s.structColInput}
                                            options={allTypeOptions}
                                            value={baseType}
                                            status={isBaseTypeChanged ? 'warning' : undefined}
                                            placeholder={t('db:dataTab.structure.colTypePlaceholder')}
                                            onChange={(val) => onBaseTypeChange(idx, val)}
                                        />
                                    </td>
                                    <td>
                                        <Input
                                            size="small"
                                            variant="borderless"
                                            className={s.structColInput}
                                            disabled={!supportsLen}
                                            value={supportsLen ? length : ''}
                                            status={isLengthChanged ? 'warning' : undefined}
                                            placeholder={supportsLen ? t('db:dataTab.structure.colLengthPlaceholder') : '-'}
                                            onChange={(e) => onLengthChange(idx, e.target.value)}
                                        />
                                    </td>
                                    <td style={{ textAlign: 'center' }}>
                                        <Switch
                                            size="small"
                                            checked={col.isNullable}
                                            checkedChildren="YES"
                                            unCheckedChildren="NO"
                                            onChange={(checked) => onColChange(idx, { isNullable: checked })}
                                        />
                                    </td>
                                    <td>
                                        <Input
                                            variant="borderless"
                                            size="small"
                                            className={s.structColInput}
                                            value={col.defaultVal || ''}
                                            status={isDefChanged ? 'warning' : undefined}
                                            placeholder={t('db:dataTab.structure.colDefaultPlaceholder')}
                                            onChange={(e) => onColChange(idx, { defaultVal: e.target.value })}
                                        />
                                    </td>
                                    <td style={{ textAlign: 'center' }}>
                                        {col.isPrimaryKey ? <span className={s.pkBadge}>PK</span> : '-'}
                                    </td>
                                    <td style={{ textAlign: 'center' }}>
                                        {col.isForeignKey ? <span className={s.fkBadge}>FK</span> : '-'}
                                    </td>
                                    <td>
                                        <Input
                                            variant="borderless"
                                            size="small"
                                            className={s.structColInput}
                                            value={col.comment || ''}
                                            disabled={dialect === 'sqlite'}
                                            status={isCommentChanged ? 'warning' : undefined}
                                            placeholder={dialect === 'sqlite' ? t('db:dataTab.structure.colCommentSqlite') : t('db:dataTab.structure.colCommentPlaceholder')}
                                            onChange={(e) => onColChange(idx, { comment: e.target.value })}
                                        />
                                    </td>
                                    <td style={{ textAlign: 'center' }}>
                                        <Popconfirm
                                            title={t('db:dataTab.structure.deleteColConfirmTitle')}
                                            description={
                                                isNew
                                                    ? t('db:dataTab.structure.deleteColDraft')
                                                    : t('db:dataTab.structure.deleteColPermanent', { name: col.name })
                                            }
                                            okText={t('common:delete', '删除')}
                                            cancelText={t('common:cancel', '取消')}
                                            okButtonProps={{ danger: true }}
                                            onConfirm={() => onDropCol(idx)}
                                        >
                                            <Button
                                                size="small"
                                                type="text"
                                                danger
                                                icon={<Trash2 size={13} />}
                                                title={t('db:dataTab.structure.deleteColTooltip')}
                                            />
                                        </Popconfirm>
                                    </td>
                                </tr>
                            )
                        })}
                        {structCols.length === 0 && (
                            <tr>
                                <td colSpan={10} className={s.dbEmpty}>
                                    {t('db:dataTab.structure.emptyColumns')}
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <AlterTableModal
                open={alterModalOpen}
                tableName={tableName}
                plan={alterPlan}
                loading={alterLoading}
                onOk={onExecuteAlter}
                onCancel={onCancelAlter}
            />
        </>
    )
}
