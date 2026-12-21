import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, ChevronRight, Copy, Home, Pencil, RotateCw } from 'lucide-react'
import { Button, Input, toast } from '@/components/ui'
import { copyText, parentRemote } from '@/utils'
import fp from './FilePanel.module.less'

interface Props {
    path: string
    homeDir: string
    loading: boolean
    navigate: (dir: string) => void
}

export default function FilePathBar({ path, homeDir, loading, navigate }: Props) {
    const { t } = useTranslation(['file', 'common'])
    const [draft, setDraft] = useState<string | null>(null)
    const crumbs = useRef<HTMLDivElement>(null)
    const input = useRef<HTMLInputElement>(null)
    const editing = draft !== null
    const parts = path.split('/').filter(Boolean)
    const edit = () => setDraft(path)

    useLayoutEffect(() => {
        if (editing) {
            input.current?.select()
            return
        }
        const el = crumbs.current
        if (!el) return
        const reveal = () => { el.scrollLeft = el.scrollWidth }
        reveal()
        const observer = new ResizeObserver(reveal)
        observer.observe(el)
        return () => observer.disconnect()
    }, [path, editing])

    return (
        <div className={fp.pathBar}>
            <Button size="sm" variant="ghost" title={t('homeDir')} aria-label={t('homeDir')}
                icon={<Home size={15} />} onClick={() => navigate(homeDir || '/')} />
            <Button size="sm" variant="ghost" title={t('parentDir')} aria-label={t('parentDir')}
                icon={<ArrowUp size={16} />} disabled={path === '/'} onClick={() => navigate(parentRemote(path))} />
            {editing ? (
                <Input ref={input} size="sm" className={fp.pathInput} value={draft} spellCheck={false}
                    aria-label={t('editPath')} onValueChange={setDraft} onBlur={() => setDraft(null)}
                    onKeyDown={e => { if (e.key === 'Escape') setDraft(null) }}
                    onPressEnter={() => {
                        setDraft(null)
                        if (draft.trim()) navigate(draft)
                    }} />
            ) : (
                <div className={fp.pathWrap}>
                    <div className={fp.crumbs} ref={crumbs} onClick={e => { if (e.target === e.currentTarget) edit() }}>
                        <button title="/" onClick={() => navigate('/')}>/</button>
                        {parts.map((name, i) => {
                            const dir = '/' + parts.slice(0, i + 1).join('/')
                            const current = i === parts.length - 1
                            return (
                                <span key={dir}>
                                    {i > 0 && <ChevronRight size={13} />}
                                    <button title={dir} aria-current={current ? 'page' : undefined}
                                        onClick={current ? edit : () => navigate(dir)}>{name}</button>
                                </span>
                            )
                        })}
                    </div>
                    <Button size="sm" variant="ghost" title={t('editPath')} aria-label={t('editPath')}
                        icon={<Pencil size={13} />} onClick={edit} />
                </div>
            )}
            <Button size="sm" variant="ghost" title={t('copyCurrentPath')} aria-label={t('copyCurrentPath')}
                icon={<Copy size={14} />} onClick={async () => {
                    if (await copyText(path)) toast.success(t('copiedCurrentPath'))
                }} />
            <Button size="sm" variant="ghost" loading={loading} title={t('common:refresh')} aria-label={t('common:refresh')}
                icon={<RotateCw size={15} />} onClick={() => navigate(path)} />
        </div>
    )
}
