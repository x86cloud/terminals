import { useTranslation } from 'react-i18next'
import { Button, Tag, Tooltip, Popconfirm, App } from 'antd'
import { Trash2, Copy } from 'lucide-react'
import { copyText } from '@/utils'
import { DbAdapter, DbTableStructure, DbConstraintMeta } from '../types'
import CreateIndexModal from './CreateIndexModal'
import CreateConstraintModal from './CreateConstraintModal'
import s from './DbDataTab.module.less'

interface DbIndexesViewProps {
    structure: DbTableStructure | null
    adapter: DbAdapter
    tableName: string
    schema?: string
    columns: string[]
    createIndexOpen: boolean
    onCloseCreateIndex: () => void
    onDropIndex: (name: string) => void
    onSuccessRefresh: () => Promise<void>
}

export function DbIndexesView({
    structure,
    adapter,
    tableName,
    schema,
    columns,
    createIndexOpen,
    onCloseCreateIndex,
    onDropIndex,
    onSuccessRefresh,
}: DbIndexesViewProps) {
    const { t } = useTranslation(['db', 'common'])

    return (
        <>
            <div className={s.dbTableScroll}>
                <table className={s.dbTable}>
                    <thead>
                        <tr>
                            <th style={{ width: 40, textAlign: 'center' }}>#</th>
                            <th>{t('db:dataTab.indexes.name')}</th>
                            <th>{t('db:dataTab.indexes.type')}</th>
                            <th>{t('db:dataTab.indexes.columns')}</th>
                            <th>{t('db:dataTab.indexes.size')}</th>
                            <th>{t('db:dataTab.indexes.definition')}</th>
                            <th style={{ width: 60, textAlign: 'center' }}>{t('db:dataTab.indexes.action')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {(structure?.indexes || []).map((idx, i) => (
                            <tr key={idx.name + '_' + i}>
                                <td style={{ textAlign: 'center', color: 'var(--text-faint)' }}>{i + 1}</td>
                                <td><strong style={{ fontFamily: 'monospace' }}>{idx.name}</strong></td>
                                <td>
                                    {idx.isPrimary ? (
                                        <Tag color="red">PRIMARY KEY</Tag>
                                    ) : idx.isUnique ? (
                                        <Tag color="orange">UNIQUE</Tag>
                                    ) : (
                                        <Tag color="geekblue">{idx.type || 'INDEX'}</Tag>
                                    )}
                                </td>
                                <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                                    {idx.columns && idx.columns.length > 0 ? idx.columns.join(', ') : '-'}
                                </td>
                                <td>{idx.size || '-'}</td>
                                <td style={{ fontFamily: 'monospace', fontSize: 12, maxWidth: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {idx.def || idx.comment || '-'}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                    {idx.isPrimary ? (
                                        <Tooltip title={t('db:dataTab.indexes.pkIndexTooltip')}>
                                            <Button size="small" type="text" disabled icon={<Trash2 size={13} />} />
                                        </Tooltip>
                                    ) : (
                                        <Popconfirm
                                            title={t('db:dataTab.indexes.deleteIndexConfirmTitle')}
                                            description={t('db:dataTab.indexes.deleteIndexConfirmContent', { name: idx.name })}
                                            okText={t('common:delete', '删除')}
                                            cancelText={t('common:cancel', '取消')}
                                            okButtonProps={{ danger: true }}
                                            onConfirm={() => onDropIndex(idx.name)}
                                        >
                                            <Button
                                                size="small"
                                                type="text"
                                                danger
                                                icon={<Trash2 size={13} />}
                                                title={t('db:dataTab.indexes.deleteIndexTooltip')}
                                            />
                                        </Popconfirm>
                                    )}
                                </td>
                            </tr>
                        ))}
                        {(!structure || structure.indexes.length === 0) && (
                            <tr>
                                <td colSpan={7} className={s.dbEmpty}>{t('db:dataTab.indexes.emptyIndexes')}</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <CreateIndexModal
                open={createIndexOpen}
                tableName={tableName}
                schema={schema}
                columns={columns}
                adapter={adapter}
                onSuccess={onSuccessRefresh}
                onCancel={onCloseCreateIndex}
            />
        </>
    )
}

interface DbConstraintsViewProps {
    structure: DbTableStructure | null
    adapter: DbAdapter
    tableName: string
    schema?: string
    columns: string[]
    createConstraintOpen: boolean
    onCloseCreateConstraint: () => void
    onDropConstraint: (c: DbConstraintMeta) => void
    onSuccessRefresh: () => Promise<void>
}

export function DbConstraintsView({
    structure,
    adapter,
    tableName,
    schema,
    columns,
    createConstraintOpen,
    onCloseCreateConstraint,
    onDropConstraint,
    onSuccessRefresh,
}: DbConstraintsViewProps) {
    const { t } = useTranslation(['db', 'common'])

    return (
        <>
            <div className={s.dbTableScroll}>
                <table className={s.dbTable}>
                    <thead>
                        <tr>
                            <th style={{ width: 40, textAlign: 'center' }}>#</th>
                            <th>{t('db:dataTab.constraints.name')}</th>
                            <th>{t('db:dataTab.constraints.type')}</th>
                            <th>{t('db:dataTab.constraints.columns')}</th>
                            <th>{t('db:dataTab.constraints.definition')}</th>
                            <th style={{ width: 60, textAlign: 'center' }}>{t('db:dataTab.constraints.action')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {(structure?.constraints || []).map((c, i) => (
                            <tr key={c.name + '_' + i}>
                                <td style={{ textAlign: 'center', color: 'var(--text-faint)' }}>{i + 1}</td>
                                <td><strong style={{ fontFamily: 'monospace' }}>{c.name}</strong></td>
                                <td>
                                    <Tag color={c.type === 'PRIMARY KEY' ? 'red' : c.type === 'FOREIGN KEY' ? 'purple' : 'cyan'}>
                                        {c.type}
                                    </Tag>
                                </td>
                                <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{c.column || '-'}</td>
                                <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                                    {c.foreignTable ? (
                                        <span>
                                            REFERENCES <strong>{(c.foreignSchema ? c.foreignSchema + '.' : '') + c.foreignTable}</strong>
                                            {`(${c.foreignColumn || ''})`}
                                        </span>
                                    ) : (
                                        c.def || '-'
                                    )}
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                    {c.type === 'PRIMARY KEY' ? (
                                        <Tooltip title={t('db:dataTab.constraints.pkConstraintTooltip')}>
                                            <Button size="small" type="text" disabled icon={<Trash2 size={13} />} />
                                        </Tooltip>
                                    ) : (
                                        <Popconfirm
                                            title={t('db:dataTab.constraints.deleteConstraintConfirmTitle')}
                                            description={
                                                adapter.dialect === 'sqlite'
                                                    ? t('db:dataTab.constraints.deleteConstraintSqlite', { name: c.name })
                                                    : t('db:dataTab.constraints.deleteConstraintDefault', { name: c.name })
                                            }
                                            okText={t('common:delete', '删除')}
                                            cancelText={t('common:cancel', '取消')}
                                            okButtonProps={{ danger: true }}
                                            onConfirm={() => onDropConstraint(c)}
                                        >
                                            <Button
                                                size="small"
                                                type="text"
                                                danger
                                                icon={<Trash2 size={13} />}
                                                title={t('db:dataTab.constraints.deleteConstraintTooltip')}
                                            />
                                        </Popconfirm>
                                    )}
                                </td>
                            </tr>
                        ))}
                        {(!structure || structure.constraints.length === 0) && (
                            <tr>
                                <td colSpan={6} className={s.dbEmpty}>{t('db:dataTab.constraints.emptyConstraints')}</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <CreateConstraintModal
                open={createConstraintOpen}
                tableName={tableName}
                schema={schema}
                columns={columns}
                adapter={adapter}
                onSuccess={onSuccessRefresh}
                onCancel={onCloseCreateConstraint}
            />
        </>
    )
}

export function DbDdlView({ ddlText }: { ddlText: string }) {
    const { t } = useTranslation(['db'])
    const { message } = App.useApp()

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
            <div style={{ position: 'absolute', top: 12, right: 16, zIndex: 10 }}>
                <Button
                    size="small"
                    icon={<Copy size={13} />}
                    onClick={async () => {
                        if (await copyText(ddlText)) message.success(t('db:dataTab.ddl.copySuccess'))
                    }}
                >
                    {t('db:dataTab.copyDdl')}
                </Button>
            </div>
            <pre className={s.ddlViewer}>{ddlText || t('db:dataTab.ddl.generating')}</pre>
        </div>
    )
}
