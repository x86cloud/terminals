import { useState } from 'react'
import { Modal, Form, FormItem, useForm, Input, Select, Button, Inline, toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import CodeEditor from '@/components/CodeEditor'
import { API } from '@/api'
import { CreateTableModal as DbCreateTableModal } from '@/components/db/CreateTableModal'

export function CreateDbModal({
    open,
    serverId,
    onClose,
    onSuccess,
}: {
    open: boolean
    serverId: string
    onClose: () => void
    onSuccess: () => void
}) {
    const { t } = useTranslation(['db', 'common'])
    const form = useForm()
    const [loading, setLoading] = useState(false)

    const handleCreate = async () => {
        try {
            const vals = await form.validateFields()
            setLoading(true)
            await API.postgresCreateDatabase(serverId, vals.name.trim(), vals.owner || '', vals.encoding || 'UTF8', '')
            form.resetFields()
            toast.success(t('postgres.obj.createDbSuccess'))
            onSuccess()
            onClose()
        } catch (e: any) {
            if (e?.errorFields) return
            toast.error(t('postgres.obj.createDbFail', { error: e.message || e }))
        } finally {
            setLoading(false)
        }
    }

    return (
        <Modal
            title={t('postgres.obj.createDbTitle')}
            open={open}
            onOpenChange={(v) => !v && onClose()}
            footer={
                <Inline justify="flex-end" gap={8}>
                    <Button onClick={onClose}>{t('postgres.obj.cancel')}</Button>
                    <Button variant="primary" loading={loading} onClick={handleCreate}>
                        {t('postgres.obj.create')}
                    </Button>
                </Inline>
            }
        >
            <Form form={form} layout="vertical" initialValues={{ encoding: 'UTF8' }}>
                <FormItem label={t('postgres.obj.dbName')} name="name" rules={[{ required: true, message: t('postgres.obj.dbNameReq') }]}>
                    <Input placeholder={t('postgres.obj.dbNamePlaceholder')} />
                </FormItem>
                <FormItem label={t('postgres.obj.encoding')} name="encoding">
                    <Select
                        options={[
                            { label: 'UTF8', value: 'UTF8' },
                            { label: 'LATIN1', value: 'LATIN1' },
                            { label: 'GBK', value: 'GBK' },
                        ]}
                    />
                </FormItem>
                <FormItem label={t('postgres.obj.owner')} name="owner">
                    <Input placeholder={t('postgres.obj.ownerDbPlaceholder')} />
                </FormItem>
            </Form>
        </Modal>
    )
}

export function CreateSchemaModal({
    open,
    serverId,
    dbName,
    onClose,
    onSuccess,
}: {
    open: boolean
    serverId: string
    dbName: string
    onClose: () => void
    onSuccess: () => void
}) {
    const { t } = useTranslation(['db', 'common'])
    const form = useForm()
    const [loading, setLoading] = useState(false)

    const handleCreate = async () => {
        try {
            const vals = await form.validateFields()
            setLoading(true)
            await API.postgresCreateSchema(serverId, dbName, vals.name.trim(), vals.owner || '')
            form.resetFields()
            onSuccess()
            onClose()
        } catch (e: any) {
            if (e?.errorFields) return
            toast.error(t('postgres.obj.createSchemaFail', { error: e.message || e }))
        } finally {
            setLoading(false)
        }
    }

    return (
        <Modal
            title={t('postgres.obj.createSchemaTitle')}
            open={open}
            onOpenChange={(v) => !v && onClose()}
            footer={
                <Inline justify="flex-end" gap={8}>
                    <Button onClick={onClose}>{t('postgres.obj.cancel')}</Button>
                    <Button variant="primary" loading={loading} onClick={handleCreate}>
                        {t('postgres.obj.create')}
                    </Button>
                </Inline>
            }
        >
            <Form form={form} layout="vertical">
                <FormItem label={t('postgres.obj.schemaName')} name="name" rules={[{ required: true, message: t('postgres.obj.schemaNameReq') }]}>
                    <Input placeholder={t('postgres.obj.schemaNamePlaceholder')} />
                </FormItem>
                <FormItem label={t('postgres.obj.owner')} name="owner">
                    <Input placeholder={t('postgres.obj.ownerSchemaPlaceholder')} />
                </FormItem>
            </Form>
        </Modal>
    )
}

export function CreateTableModal({
    open,
    serverId,
    dbName,
    schema,
    onClose,
    onSuccess,
}: {
    open: boolean
    serverId: string
    dbName: string
    schema: string
    onClose: () => void
    onSuccess: () => void
}) {
    const { t } = useTranslation(['db', 'common'])
    const [loading, setLoading] = useState(false)
    const [errorMsg, setErrorMsg] = useState('')

    const handleCreate = async (tableName: string, defs: string) => {
        setLoading(true)
        setErrorMsg('')
        try {
            await API.postgresCreateTable(serverId, dbName, schema, tableName, defs)
            onSuccess()
            onClose()
        } catch (e: any) {
            const msg = t('postgres.obj.createTableFail', { error: e.message || e })
            setErrorMsg(msg)
            toast.error(msg)
        } finally {
            setLoading(false)
        }
    }

    return (
        <DbCreateTableModal
            open={open}
            dialect="postgres"
            schema={schema}
            title={t('postgres.obj.createTableTitle', { schema })}
            busy={loading}
            errorMsg={errorMsg}
            onClose={() => {
                setErrorMsg('')
                onClose()
            }}
            onConfirm={handleCreate}
        />
    )
}
