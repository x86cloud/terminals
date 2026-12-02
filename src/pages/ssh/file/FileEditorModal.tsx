import { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Button, Tag, Spin, Space, App } from 'antd'
import { useTranslation } from 'react-i18next'
import { FileText, Save } from 'lucide-react'
import CodeEditor, { LangKey } from '@/components/CodeEditor'
import { API } from '@/api'
import { errorMessage } from '@/utils'
import m from '@/pages/ssh/file/FileEditorModal.module.less'

interface Props {
    open: boolean
    sessionId?: string
    filePath: string
    readContent?: (filePath: string) => Promise<string>
    writeContent?: (filePath: string, content: string) => Promise<void>
    onClose: () => void
}

function detectLang(fileName: string): LangKey {
    const lower = fileName.toLowerCase()
    if (lower.endsWith('.json')) return 'json'
    if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
    if (lower.endsWith('.sql')) return 'sql'
    return 'plain'
}

export default function FileEditorModal({
    open,
    sessionId = '',
    filePath,
    readContent,
    writeContent,
    onClose,
}: Props) {
    const { t } = useTranslation(['file', 'common'])
    const { message, modal } = App.useApp()
    const [content, setContent] = useState('')
    const [originalContent, setOriginalContent] = useState('')
    const [loading, setLoading] = useState(false)
    const [saving, setSaving] = useState(false)

    const onCloseRef = useRef(onClose)
    onCloseRef.current = onClose
    const readContentRef = useRef(readContent)
    readContentRef.current = readContent
    const writeContentRef = useRef(writeContent)
    writeContentRef.current = writeContent
    const tRef = useRef(t)
    tRef.current = t
    const messageRef = useRef(message)
    messageRef.current = message

    useEffect(() => {
        if (!open || !filePath) return
        let mounted = true
        setLoading(true)
        const loader = readContentRef.current
            ? readContentRef.current(filePath)
            : API.readRemoteFile(sessionId, filePath)
        loader
            .then((text) => {
                if (!mounted) return
                setContent(text || '')
                setOriginalContent(text || '')
            })
            .catch((err) => {
                if (!mounted) return
                messageRef.current.error(
                    tRef.current('file:editor.readFileFailed', { error: errorMessage(err) })
                )
                onCloseRef.current()
            })
            .finally(() => {
                if (mounted) setLoading(false)
            })
        return () => {
            mounted = false
        }
    }, [open, sessionId, filePath])

    const isModified = content !== originalContent

    const handleRequestClose = useCallback(() => {
        if (!isModified) {
            onCloseRef.current()
            return
        }
        modal.confirm({
            title: tRef.current('file:editor.unsavedTitle', '有未保存的更改'),
            content: tRef.current('file:editor.unsavedDesc', '当前文件尚未保存，确定要放弃更改并关闭吗？'),
            okText: tRef.current('common:discard', '放弃更改'),
            cancelText: tRef.current('common:cancel', '取消'),
            okButtonProps: { danger: true },
            onOk: () => {
                onCloseRef.current()
            },
        })
    }, [isModified, modal])

    const handleSave = useCallback(async () => {
        if (!open || !filePath || saving) return
        setSaving(true)
        try {
            if (writeContentRef.current) {
                await writeContentRef.current(filePath, content)
            } else {
                await API.writeRemoteFile(sessionId, filePath, content)
            }
            setOriginalContent(content)
            message.success(t('file:editor.savedFile', { name: filePath.split('/').pop() }))
        } catch (err) {
            message.error(t('file:editor.saveFileFailed', { error: errorMessage(err) }))
        } finally {
            setSaving(false)
        }
    }, [open, sessionId, filePath, content, saving, t, message])

    const fileName = filePath.split('/').pop() || filePath
    const lang: LangKey = detectLang(fileName)

    return (
        <Modal
            open={open}
            onCancel={handleRequestClose}
            width={860}
            style={{ top: 40 }}
            title={
                <div className={m.titleRow}>
                    <FileText size={16} />
                    <span className={m.fileName}>{fileName}</span>
                    <span className={m.filePath}>({filePath})</span>
                    {isModified && <Tag color="warning">{t('file:editor.modified')}</Tag>}
                </div>
            }
            footer={
                <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button onClick={handleRequestClose}>{t('common:close')}</Button>
                    <Button
                        type="primary"
                        icon={<Save size={13} />}
                        loading={saving}
                        disabled={saving || !isModified}
                        onClick={handleSave}
                    >
                        {t('common:save')}
                    </Button>
                </Space>
            }
        >
            <div className={m.editorContainer}>
                {loading ? (
                    <div className={m.loadingBox}>
                        <Spin tip={t('file:editor.readingRemote')} />
                    </div>
                ) : (
                    <CodeEditor
                        value={content}
                        onChange={setContent}
                        lang={lang}
                        height="100%"
                        onModEnter={handleSave}
                    />
                )}
            </div>
        </Modal>
    )
}
