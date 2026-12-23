import { useState, useEffect, useMemo, useRef } from 'react'
import { Button, Segmented, Inline, Tooltip, Tag, Modal, Textarea, toast } from '@/components/ui'
import { Sparkles, Minimize2, Copy, Save, Plus, Check, AlertCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CodeEditor from '@/components/CodeEditor'
import { API } from '@/api'
import { RedisSessionInfo, RedisValue } from '@/types'
import { formatBytes } from '../redisTypes'
import { stringToBase64 } from '@/utils'
import s from './viewers.module.less'

interface Props {
    session: RedisSessionInfo
    selected: string
    value: RedisValue
    onReload: () => void
    flash?: (m: string) => void
}

type ViewFormat = 'text' | 'json' | 'base64'

export default function StringViewer({ session, selected, value, onReload, flash }: Props) {
    const { t } = useTranslation('redis')
    const rawVal = typeof value.value === 'string' ? value.value : String(value.value ?? '')
    const [content, setContent] = useState(rawVal)
    const [format, setFormat] = useState<ViewFormat>(() => (/^\s*[[{]/.test(rawVal) ? 'json' : 'text'))
    const [saving, setSaving] = useState(false)
    const [appendModal, setAppendModal] = useState(false)
    const [appendVal, setAppendVal] = useState('')
    const [copied, setCopied] = useState(false)
    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const [jsonStatus, setJsonStatus] = useState<{ valid: boolean; error: string | null } | null>(null)

    useEffect(() => () => {
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }, [])

    useEffect(() => {
        const nextVal = typeof value.value === 'string' ? value.value : String(value.value ?? '')
        setContent(nextVal)
        if (/^\s*[[{]/.test(nextVal)) {
            setFormat('json')
        }
    }, [value.value, selected])

    const isDirty = content !== rawVal

    // Debounced JSON Validation
    useEffect(() => {
        if (!content.trim()) {
            setJsonStatus(null)
            return
        }
        const timer = setTimeout(() => {
            try {
                JSON.parse(content)
                setJsonStatus({ valid: true, error: null })
            } catch (e: any) {
                setJsonStatus({ valid: false, error: e?.message || t('viewers.string.syntaxError') })
            }
        }, 200)
        return () => clearTimeout(timer)
    }, [content, t])

    const beautifyJson = () => {
        try {
            const obj = JSON.parse(content)
            setContent(JSON.stringify(obj, null, 2))
            setFormat('json')
            toast.success(t('viewers.string.formattedSuccess'))
        } catch {
            toast.warning(t('viewers.string.notJsonWarn'))
        }
    }

    const minifyJson = () => {
        try {
            const obj = JSON.parse(content)
            setContent(JSON.stringify(obj))
            setFormat('json')
            toast.success(t('viewers.string.compressedSuccess'))
        } catch {
            toast.warning(t('viewers.string.notJsonWarn'))
        }
    }

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(content)
            setCopied(true)
            if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
            copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
            toast.success(t('viewers.string.copiedSuccess'))
        } catch {
            toast.error(t('viewers.string.copyFail'))
        }
    }

    const handleSave = async () => {
        setSaving(true)
        try {
            await API.redisSet(session.id, selected, 'string', content, value.ttl, true)
            toast.success(t('viewers.string.saveSuccess'))
            if (flash) flash(t('viewers.string.saved'))
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.string.saveFail', { error: e?.message || e }))
        } finally {
            setSaving(false)
        }
    }

    const handleAppend = async () => {
        if (!appendVal) return
        try {
            await API.redisStringAppend(session.id, selected, appendVal)
            toast.success(t('viewers.string.appendSuccess'))
            setAppendModal(false)
            setAppendVal('')
            onReload()
        } catch (e: any) {
            toast.error(t('viewers.string.appendFail', { error: e?.message || e }))
        }
    }

    // Base64 representation (only computed when format === 'base64')
    const base64Content = useMemo(() => {
        if (format !== 'base64') return ''
        try {
            return stringToBase64(content)
        } catch {
            return t('viewers.string.cannotBase64')
        }
    }, [format, content, t])

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault()
            if (isDirty && !saving) {
                void handleSave()
            }
        }
    }

    return (
        <div className={s.viewerContainer} onKeyDown={handleKeyDown}>
            <div className={s.viewerToolbar}>
                <div className={s.toolbarLeft}>
                    <Segmented
                        size="sm"
                        value={format}
                        onValueChange={(v) => setFormat(v as ViewFormat)}
                        options={[
                            { value: 'text', label: t('viewers.string.plainText') },
                            { value: 'json', label: 'JSON' },
                            { value: 'base64', label: 'Base64' },
                        ]}
                    />
                    {jsonStatus && (
                        <Tooltip content={jsonStatus.valid ? t('viewers.string.jsonValid') : jsonStatus.error}>
                            <Tag
                                icon={jsonStatus.valid ? <Check size={11} /> : <AlertCircle size={11} />}
                                tone={jsonStatus.valid ? 'success' : 'error'}
                                style={{ cursor: 'help' }}
                            >
                                {jsonStatus.valid ? t('viewers.string.jsonValid') : t('viewers.string.jsonInvalid')}
                            </Tag>
                        </Tooltip>
                    )}
                    {isDirty && <Tag tone="warning">{t('viewers.string.unformatted')}</Tag>}
                </div>

                <div className={s.toolbarRight}>
                    {format === 'json' && (
                        <Inline gap={4}>
                            <Tooltip content={t('viewers.string.beautifyTooltip')}>
                                <Button size="sm" aria-label={t('viewers.string.beautify')} variant="ghost" icon={<Sparkles size={13} />} onClick={beautifyJson}>
                                    <span className={s.actionLabel}>{t('viewers.string.beautify')}</span>
                                </Button>
                            </Tooltip>
                            <Tooltip content={t('viewers.string.compressTooltip')}>
                                <Button size="sm" aria-label={t('viewers.string.compress')} variant="ghost" icon={<Minimize2 size={13} />} onClick={minifyJson}>
                                    <span className={s.actionLabel}>{t('viewers.string.compress')}</span>
                                </Button>
                            </Tooltip>
                        </Inline>
                    )}
                    <Tooltip content={t('viewers.string.appendTooltip')}>
                        <Button size="sm" aria-label={t('viewers.string.append')} icon={<Plus size={13} />} onClick={() => setAppendModal(true)}>
                            <span className={s.actionLabel}>{t('viewers.string.append')}</span>
                        </Button>
                    </Tooltip>
                    <Tooltip content={t('viewers.string.copyTooltip')}>
                        <Button size="sm" aria-label={t('viewers.common.copy')} icon={copied ? <Check size={13} /> : <Copy size={13} />} onClick={handleCopy}>
                            <span className={s.actionLabel}>{copied ? t('viewers.common.copied') : t('viewers.common.copy')}</span>
                        </Button>
                    </Tooltip>
                    <Button
                        size="sm"
                        variant="primary"
                        icon={<Save size={13} />}
                        loading={saving}
                        disabled={!isDirty}
                        onClick={handleSave}
                    >
                        {t('viewers.string.saveChanges')}
                    </Button>
                </div>
            </div>

            <div className={s.editorArea}>
                {format === 'base64' ? (
                    <CodeEditor
                        value={base64Content}
                        onChange={() => {}}
                        lang="plain"
                        readOnly
                        height="100%"
                        lineNumbers
                    />
                ) : (
                    <CodeEditor
                        value={content}
                        onChange={setContent}
                        lang={format === 'json' ? 'json' : 'plain'}
                        height="100%"
                        lineNumbers
                        placeholder={t('viewers.string.contentPlaceholder')}
                    />
                )}
            </div>

            <div className={s.footerBar}>
                <span className={s.countBadge}>
                    {t('viewers.string.statHint', { len: content.length, size: formatBytes(new Blob([content]).size) })}
                </span>
                <span style={{ color: 'var(--text-dim)' }}>
                    {t('viewers.string.shortcutHint')}
                </span>
            </div>

            <Modal
                title={t('viewers.string.appendTitle')}
                open={appendModal}
                onOpenChange={(open) => {
                    setAppendModal(open)
                    if (!open) setAppendVal('')
                }}
                footer={
                    <>
                        <Button
                            size="sm"
                            onClick={() => {
                                setAppendModal(false)
                                setAppendVal('')
                            }}
                        >
                            {t('viewers.common.cancel')}
                        </Button>
                        <Button size="sm" variant="primary" onClick={handleAppend}>
                            {t('viewers.string.appendOk')}
                        </Button>
                    </>
                }
            >
                <div style={{ marginTop: 12 }}>
                    <Textarea
                        rows={4}
                        placeholder={t('viewers.string.appendPlaceholder')}
                        value={appendVal}
                        onChange={(e) => setAppendVal(e.target.value)}
                    />
                </div>
            </Modal>
        </div>
    )
}
