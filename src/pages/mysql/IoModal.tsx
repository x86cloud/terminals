import { useState } from 'react'
import { Modal, Segmented, Input, Textarea, InputNumber, Alert, Button, Inline } from '@/components/ui'
import { useTranslation } from 'react-i18next'

export interface ExportOptions {
    mode: 'sql' | 'csv' | 'json'
    source: 'table' | 'query'
    table: string
    sqlText: string
    limit: number
}

export interface ImportOptions {
    mode: 'sql' | 'csv' | 'json'
    table: string
}

export default function IoModal(props: {
    kind: 'export' | 'import'
    table: string
    sqlText: string
    busy: boolean
    msg: string
    onClose: () => void
    onExport: (o: ExportOptions) => void
    onImport: (o: ImportOptions) => void
}) {
    const { kind, table, sqlText, busy, msg, onClose, onExport, onImport } = props
    const { t } = useTranslation(['db', 'common'])
    const [mode, setMode] = useState<'sql' | 'csv' | 'json'>('sql')
    const [source, setSource] = useState<'table' | 'query'>('table')
    const [tableName, setTableName] = useState(table)
    const [customSql, setCustomSql] = useState(
        sqlText || (table ? `SELECT * FROM \`${table.replace(/`/g, '``')}\` LIMIT 100;` : '')
    )
    const [limit, setLimit] = useState(0)

    const canExport = source === 'table' ? tableName.trim() !== '' : customSql.trim() !== ''
    const canImport = mode === 'sql' ? true : tableName.trim() !== ''

    const handleOk = () => {
        if (kind === 'export') {
            onExport({ mode, source, table: tableName.trim(), sqlText: customSql, limit })
        } else {
            onImport({ mode, table: tableName.trim() })
        }
    }

    return (
        <Modal
            closable={false}
            open={true}
            title={kind === 'export' ? t('db:io.exportTitle') : t('db:io.importTitle')}
            onOpenChange={(v) => { if (!v && !busy) onClose() }}
            width={520}
            footer={
                <Inline gap={8} justify="end">
                    <Button onClick={() => !busy && onClose()} disabled={busy}>{t('common:cancel')}</Button>
                    <Button
                        variant="primary"
                        loading={busy}
                        disabled={busy || (kind === 'export' ? !canExport : !canImport)}
                        onClick={handleOk}
                    >
                        {kind === 'export' ? t('db:io.exportBtn') : t('db:io.importBtn')}
                    </Button>
                </Inline>
            }
        >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '10px 0' }}>
                <div>
                    <label style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6, display: 'block' }}>{t('db:io.format')}</label>
                    <Segmented
                        size="sm"
                        value={mode}
                        onValueChange={(v) => setMode(v as 'sql' | 'csv' | 'json')}
                        options={[
                            { label: 'SQL', value: 'sql' },
                            { label: 'CSV', value: 'csv' },
                            { label: 'JSON', value: 'json' },
                        ]}
                    />
                </div>

                {kind === 'export' ? (
                    <>
                        <div>
                            <label style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6, display: 'block' }}>{t('db:io.source')}</label>
                            <Segmented
                                size="sm"
                                value={source}
                                onValueChange={(v) => setSource(v as 'table' | 'query')}
                                options={[
                                    { label: t('db:io.currentTable'), value: 'table', disabled: !table },
                                    { label: t('db:io.queryResult'), value: 'query' },
                                ]}
                            />
                        </div>
                        {source === 'table' ? (
                            <div>
                                <label style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6, display: 'block' }}>{t('db:io.tableName')}</label>
                                <Input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder={t('db:io.targetTableName')} />
                            </div>
                        ) : (
                            <div>
                                <label style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6, display: 'block' }}>{t('db:io.querySql')}</label>
                                <Textarea
                                    value={customSql}
                                    onChange={(e) => setCustomSql(e.target.value)}
                                    rows={4}
                                    style={{ fontFamily: 'monospace', fontSize: 12 }}
                                    placeholder="SELECT * FROM ..."
                                />
                            </div>
                        )}
                        <div>
                            <label style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6, display: 'block' }}>{t('db:io.limitRows')}</label>
                            <InputNumber min={0} value={limit} onValueChange={(v) => setLimit(v ?? 0)} style={{ width: '100%' }} />
                        </div>
                    </>
                ) : (
                    <div>
                        <label style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6, display: 'block' }}>
                            {mode === 'sql' ? t('db:io.targetDb') : t('db:io.targetTableName')}{t('db:io.csvJsonReq')}
                        </label>
                        <Input
                            value={tableName}
                            onChange={(e) => setTableName(e.target.value)}
                            placeholder={mode === 'sql' ? t('db:io.sqlDbPlaceholder') : t('db:io.importTablePlaceholder')}
                        />
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 6 }}>
                            {mode === 'sql' ? t('db:io.sqlHint')
                                : mode === 'json' ? t('db:io.jsonHint')
                                    : t('db:io.csvHint')}
                        </div>
                    </div>
                )}

                {msg && (
                    <Alert
                        variant={msg.includes('失败') || msg.toLowerCase().includes('fail') || msg.toLowerCase().includes('error') ? 'error' : 'success'}
                        title={msg}
                    />
                )}
            </div>
        </Modal>
    )
}
