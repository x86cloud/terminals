import { useEffect, useMemo, useRef } from 'react'
import { Button, Form, FormItem, Input, Modal, Select, useForm } from '@/components/ui'
import { FileCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getFolderOptions } from './apiTypes'
import type { ApiState } from './useApi'

interface Props {
    state: ApiState
}

export default function SaveApiModal({ state }: Props) {
    const { t } = useTranslation(['api', 'common'])
    const {
        saveModalOpen,
        setSaveModalOpen,
        saveModalMode,
        currentApiName,
        method,
        url,
        mode,
        apiTree,
        saveAsNewApi,
        saveCurrentApi,
        currentApiId,
    } = state

    const form = useForm()
    const folderOptions = useMemo(() => getFolderOptions(apiTree), [apiTree])
    const prevOpenRef = useRef(false)

    useEffect(() => {
        const wasOpen = prevOpenRef.current
        prevOpenRef.current = saveModalOpen
        if (saveModalOpen && !wasOpen) {
            const defaultName = currentApiName || (mode === 'ws' ? t('api:saveModal.defaultWs', { defaultValue: 'WebSocket 连接' }) : `${method} ${url || t('api:saveModal.newApiFallback', { defaultValue: '新接口' })}`)
            form.setFieldsValue({
                name: defaultName,
                folderId: folderOptions.length > 0 ? folderOptions[0].value : undefined,
            })
        }
    }, [saveModalOpen, currentApiName, method, url, mode, form, folderOptions, t])

    const handleOk = async () => {
        try {
            const values = await form.validateFields()
            const name = values.name.trim()
            const folderId = values.folderId || null

            if (saveModalMode === 'save' && currentApiId) {
                saveCurrentApi(name)
            } else {
                saveAsNewApi(name, folderId)
            }
            setSaveModalOpen(false)
        } catch {
            /* 校验失败 */
        }
    }

    return (
        <Modal
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <FileCode size={16} />
                    <span>{saveModalMode === 'saveAs' ? t('api:saveModal.titleSaveAs', { defaultValue: '另存为新接口' }) : t('api:saveModal.titleSave', { defaultValue: '保存接口' })}</span>
                </div>
            }
            open={saveModalOpen}
            onOpenChange={(open) => { if (!open) setSaveModalOpen(false) }}
            destroyOnClose
            width={480}
            footer={
                <>
                    <Button onClick={() => setSaveModalOpen(false)}>
                        {t('common:cancel', { defaultValue: '取消' })}
                    </Button>
                    <Button variant="primary" onClick={() => void handleOk()}>
                        {t('common:save', { defaultValue: '保存' })}
                    </Button>
                </>
            }
        >
            <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
                <FormItem
                    label={t('api:saveModal.apiName', { defaultValue: '接口名称' })}
                    name="name"
                    rules={[{ required: true, message: t('api:saveModal.apiNameRequired', { defaultValue: '请输入接口名称' }) }]}
                >
                    <Input style={{ height: 34 }} placeholder={t('api:saveModal.apiNamePlaceholder', { defaultValue: '例如: 获取用户信息' })} autoFocus spellCheck={false} />
                </FormItem>

                <FormItem label={t('api:saveModal.belongFolder', { defaultValue: '归属分组' })} name="folderId">
                    <Select
                        style={{ height: 34 }}
                        placeholder={t('api:saveModal.selectFolderPlaceholder', { defaultValue: '选择分组 (可选，默认根目录)' })}
                        allowClear
                        options={[
                            { label: t('api:saveModal.rootFolderOption', { defaultValue: '（根目录 / 无分组）' }), value: '' },
                            ...folderOptions,
                        ]}
                    />
                </FormItem>
            </Form>
        </Modal>
    )
}
