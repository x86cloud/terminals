import React, { useState, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Form, FormItem, Input, Select, Switch, Button, Inline, Tooltip, toast } from '@/components/ui'
import { KeyRound, Sparkles, HelpCircle } from 'lucide-react'
import CodeEditor from '@/components/CodeEditor'
import { DbAdapter } from '../types'

interface CreateIndexModalProps {
    open: boolean
    tableName: string
    schema?: string
    columns: string[]
    adapter: DbAdapter
    onSuccess: () => void
    onCancel: () => void
}

export const CreateIndexModal: React.FC<CreateIndexModalProps> = ({
    open,
    tableName,
    columns,
    adapter,
    onSuccess,
    onCancel,
}) => {
    const { t } = useTranslation(['db', 'common'])
    const [name, setName] = useState('')
    const [isUnique, setIsUnique] = useState(false)
    const [selectedCols, setSelectedCols] = useState<string[]>([])
    const [loading, setLoading] = useState(false)
    const [isCustomName, setIsCustomName] = useState(false)

    // 重置状态
    useEffect(() => {
        if (open) {
            setName('')
            setIsUnique(false)
            setSelectedCols([])
            setLoading(false)
            setIsCustomName(false)
        }
    }, [open])

    // 智能建议索引名称
    useEffect(() => {
        if (!isCustomName) {
            if (selectedCols.length > 0) {
                const prefix = isUnique ? 'uk' : 'idx'
                const colsPart = selectedCols.slice(0, 3).join('_')
                const rawName = `${prefix}_${tableName}_${colsPart}`
                setName(rawName.length > 60 ? rawName.slice(0, 60) : rawName)
            } else {
                setName('')
            }
        }
    }, [selectedCols, isUnique, tableName, isCustomName])

    // 实时预览 SQL
    const previewSql = useMemo(() => {
        if (!name.trim() || selectedCols.length === 0 || !adapter.previewCreateIndexSql) {
            return t('db:modals.createIndex.placeholderTip')
        }
        try {
            return adapter.previewCreateIndexSql({
                name: name.trim(),
                isUnique,
                columns: selectedCols,
            })
        } catch (e: any) {
            return t('db:modals.createIndex.generateSqlFail', { msg: e.message || e })
        }
    }, [name, isUnique, selectedCols, adapter, t])

    const handleOk = async () => {
        const cleanName = name.trim()
        if (!cleanName) {
            toast.warning(t('db:modals.createIndex.enterIndexName'))
            return
        }
        if (selectedCols.length === 0) {
            toast.warning(t('db:modals.createIndex.selectAtLeastOneCol'))
            return
        }
        if (!adapter.createIndex) {
            toast.error(t('db:modals.createIndex.unsupportedCreateIndex'))
            return
        }

        setLoading(true)
        try {
            await adapter.createIndex({
                name: cleanName,
                isUnique,
                columns: selectedCols,
            })
            toast.success(t('db:modals.createIndex.createIndexSuccess', { name: cleanName }))
            onSuccess()
        } catch (e: any) {
            toast.error(t('db:modals.createIndex.createIndexFail', { msg: e.message || e }))
        } finally {
            setLoading(false)
        }
    }

    return (
        <Modal
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <KeyRound size={17} style={{ color: '#1677ff' }} />
                    <span>
                        {t('db:modals.createIndex.title', { tableName })}
                    </span>
                </div>
            }
            open={open}
            onOpenChange={(next) => {
                if (!next && !loading) onCancel()
            }}
            width={620}
            destroyOnClose
            maskClosable={false}
            footer={
                <Inline gap={8} justify="end">
                    <Button onClick={onCancel} disabled={loading}>
                        {t('common:cancel')}
                    </Button>
                    <Button variant="primary" loading={loading} onClick={handleOk}>
                        {t('common:ok')}
                    </Button>
                </Inline>
            }
        >
            <Form layout="vertical" style={{ marginTop: 16 }}>
                <FormItem
                    label={
                        <Inline gap={4}>
                            <span>{t('db:modals.createIndex.columnsLabel')}</span>
                            <Tooltip content={t('db:modals.createIndex.columnsTooltip')}>
                                <HelpCircle size={13} style={{ color: 'var(--text-secondary)', cursor: 'help' }} />
                            </Tooltip>
                        </Inline>
                    }
                    required
                >
                    <Select
                        multiple
                        placeholder={t('db:modals.createIndex.columnsPlaceholder')}
                        value={selectedCols}
                        onValueChange={(vals) => setSelectedCols(vals)}
                        options={columns.map((colName) => ({ value: colName, label: colName }))}
                        style={{ width: '100%' }}
                    />
                </FormItem>

                <div style={{ display: 'flex', gap: 16 }}>
                    <FormItem
                        label={
                            <Inline gap={4}>
                                <span>{t('db:modals.createIndex.uniqueType')}</span>
                                <Tooltip content={t('db:modals.createIndex.uniqueTooltip')}>
                                    <HelpCircle size={13} style={{ color: 'var(--text-secondary)', cursor: 'help' }} />
                                </Tooltip>
                            </Inline>
                        }
                        style={{ flex: '0 0 auto' }}
                    >
                        <Inline gap={8} style={{ height: 32 }}>
                            <Switch
                                checked={isUnique}
                                onCheckedChange={(val) => setIsUnique(val)}
                            />
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                                {isUnique ? t('db:modals.createIndex.uniqueChecked') : t('db:modals.createIndex.normalUnchecked')}
                            </span>
                        </Inline>
                    </FormItem>

                    <FormItem
                        label={t('db:modals.createIndex.nameLabel')}
                        required
                        style={{ flex: 1 }}
                    >
                        <Input
                            placeholder={t('db:modals.createIndex.namePlaceholder')}
                            value={name}
                            onChange={(e) => {
                                setIsCustomName(true)
                                setName(e.target.value)
                            }}
                            suffix={
                                !isCustomName && selectedCols.length > 0 ? (
                                    <span title={t('db:modals.createIndex.smartNaming')} style={{ display: 'inline-flex', alignItems: 'center' }}>
                                        <Sparkles size={13} style={{ color: '#fa8c16' }} />
                                    </span>
                                ) : undefined
                            }
                        />
                    </FormItem>
                </div>

                <FormItem label={t('db:modals.createIndex.ddlPreview')}>
                    <CodeEditor value={previewSql} onChange={() => {}} lang="sql" height="110px" readOnly />
                </FormItem>
            </Form>
        </Modal>
    )
}

export default CreateIndexModal
