import { useEffect, useRef, useState } from 'react'
import { Button, Popconfirm, toast } from '@/components/ui'
import { BookOpen, Edit3, Eye, Lock, Save, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MarkdownViewer } from '@/components/common/MarkdownViewer'
import type { WikiPageDetail } from '@/types'
import s from '../WikiPage.module.less'

interface Props {
    page: WikiPageDetail | null
    onSave: (relPath: string, content: string) => Promise<void>
    onDelete: (relPath: string) => Promise<void>
    onWikiLinkClick: (target: string) => void
}

const PROTECTED_ROOTS = new Set(['index.md', 'log.md', 'SCHEMA.md'])

function stripFrontmatter(raw: string): string {
    return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
}

export default function WikiViewer({ page, onSave, onDelete, onWikiLinkClick }: Props) {
    const { t } = useTranslation(['wiki', 'common'])
    const [mode, setMode] = useState<'view' | 'edit' | 'preview'>('view')
    const [draft, setDraft] = useState('')
    const [saving, setSaving] = useState(false)
    const lastRelPathRef = useRef<string | null>(null)
    const lastContentRef = useRef<string>('')

    useEffect(() => {
        const nextPath = page?.relPath ?? null
        const nextContent = page?.content ?? ''
        if (nextPath !== lastRelPathRef.current) {
            lastRelPathRef.current = nextPath
            lastContentRef.current = nextContent
            setMode('view')
            setDraft(nextContent)
            return
        }
        if (nextContent !== lastContentRef.current) {
            const wasDirty = draft !== lastContentRef.current
            lastContentRef.current = nextContent
            if (mode === 'view' || !wasDirty) {
                setDraft(nextContent)
            }
        }
    }, [page?.relPath, page?.content, mode, draft])

    if (!page) {
        return (
            <div className={s.viewerPane}>
                <div className={s.emptyState}>
                    <div className={s.emptyIcon}>
                        <BookOpen size={24} />
                    </div>
                    <h3 style={{ margin: 0 }}>{t('wiki:viewer.emptyTitle')}</h3>
                    <p style={{ maxWidth: 420, margin: 0, fontSize: 12.5 }}>
                        {t('wiki:viewer.emptyHint')}
                    </p>
                </div>
            </div>
        )
    }

    const canEdit = !page.readOnly
    const canDelete = !PROTECTED_ROOTS.has(page.relPath)

    const handleSave = async () => {
        if (saving) return
        setSaving(true)
        try {
            await onSave(page.relPath, draft)
            setMode('view')
            toast.success(t('wiki:actions.saveSuccess'))
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className={s.viewerPane}>
            <div className={s.viewerHeader}>
                <div className={s.viewerBreadcrumbs}>
                    <span className={s.viewerTitle}>{page.title}</span>
                    <span className={s.viewerRelPath}>{page.relPath}</span>
                </div>

                <div className={s.viewerActions}>
                    {canEdit && mode === 'view' && (
                        <Button
                            size="sm"
                            icon={<Edit3 size={12} />}
                            onClick={() => {
                                setDraft(page.content)
                                setMode('edit')
                            }}
                        >
                            {t('wiki:actions.edit')}
                        </Button>
                    )}

                    {canEdit && mode !== 'view' && (
                        <>
                            <Button
                                size="sm"
                                variant="primary"
                                icon={<Save size={12} />}
                                loading={saving}
                                onClick={() => void handleSave()}
                            >
                                {t('wiki:actions.save')}
                            </Button>
                            <Button
                                size="sm"
                                icon={<X size={12} />}
                                onClick={() => {
                                    setDraft(page.content)
                                    setMode('view')
                                }}
                            >
                                {t('wiki:actions.cancelEdit')}
                            </Button>
                            {mode === 'edit' ? (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={<Eye size={12} />}
                                    onClick={() => setMode('preview')}
                                >
                                    {t('wiki:actions.preview')}
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={<Edit3 size={12} />}
                                    onClick={() => setMode('edit')}
                                >
                                    {t('wiki:actions.edit')}
                                </Button>
                            )}
                        </>
                    )}

                    {canDelete && (
                        <Popconfirm
                            title={t('wiki:actions.deleteConfirm', { path: page.relPath })}
                            confirmText={t('wiki:actions.delete')}
                            cancelText={t('common:cancel')}
                            danger
                            onConfirm={() => void onDelete(page.relPath)}
                        >
                            <Button size="sm" variant="danger-ghost" icon={<Trash2 size={12} />} />
                        </Popconfirm>
                    )}
                </div>
            </div>

            {page.readOnly && (
                <div className={s.rawBanner}>
                    <Lock size={13} />
                    <span>{t('wiki:viewer.readOnlyRaw')}</span>
                </div>
            )}

            {mode === 'edit' ? (
                <div className={s.editorWrap}>
                    <textarea
                        className={s.editorTextarea}
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                                e.preventDefault()
                                void handleSave()
                            }
                        }}
                    />
                </div>
            ) : (
                <div className={s.viewerScroll}>
                    <div className={s.viewerInner}>
                        <MarkdownViewer
                            content={mode === 'preview' ? stripFrontmatter(draft) : page.body}
                            className={s.markdownProse}
                            onWikiLinkClick={onWikiLinkClick}
                        />
                    </div>
                </div>
            )}
        </div>
    )
}
