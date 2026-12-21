import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronRight, CircleAlert, CircleSlash, Copy, Loader2, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { copyText } from '@/utils'
import s from '../AgentPage.module.less'

type State = 'running' | 'completed' | 'failed' | 'cancelled'

export function duration(ms: number) {
    if (!(ms > 0)) return ''
    if (ms < 1000) return Math.ceil(ms) + ' ms'
    const seconds = Math.round(ms / 100) / 10
    if (seconds < 60) return seconds + 's'
    return Math.floor(seconds / 60) + 'm ' + Math.floor(seconds % 60) + 's'
}

export function CopyButton({ value, label }: { value: string; label: string }) {
    const { t } = useTranslation('agent')
    const [copied, setCopied] = useState(false)
    const timer = useRef<number | undefined>(undefined)
    useEffect(() => () => clearTimeout(timer.current), [])
    const title = copied ? t('actions.copied') : label
    return <button type="button" className={s.copyBtn} title={title} aria-label={title}
        onClick={async () => {
            if (!await copyText(value)) return
            setCopied(true)
            clearTimeout(timer.current)
            timer.current = window.setTimeout(() => setCopied(false), 1500)
        }}>
        {copied ? <Check size={13} /> : <Copy size={13} />}
    </button>
}

interface ActivityProps {
    icon: LucideIcon
    label: string
    subject?: string
    status?: State
    durationMs?: number
    children?: ReactNode
    action?: ReactNode
}

export function Activity({ icon, label, subject, status, durationMs = 0, children, action }: ActivityProps) {
    const { t } = useTranslation('agent')
    const id = useId()
    const [open, setOpen] = useState(false)
    const row = useRef<HTMLDivElement>(null)
    useEffect(() => {
        if (!open || !row.current) return
        const element = row.current
        const viewport = element.closest('[data-transcript]')
        if (viewport && element.getBoundingClientRect().bottom > viewport.getBoundingClientRect().bottom) {
            element.scrollIntoView({ block: element.clientHeight > viewport.clientHeight ? 'start' : 'nearest' })
        }
    }, [open])
    const Icon = status === 'running' ? Loader2 : status === 'failed' ? CircleAlert : status === 'cancelled' ? CircleSlash : icon
    const statusText = status ? t('subRun.' + status) : ''
    return <div ref={row} className={s.activity} data-status={status}>
        <div className={s.activityLine}>
            <button type="button" className={s.activityToggle}
                title={[label, subject, statusText].filter(Boolean).join(' · ')}
                aria-expanded={open} aria-controls={id} onClick={() => setOpen(v => !v)}>
                <Icon size={15} className={status === 'running' ? s.spin : undefined} aria-hidden />
                <span className={s.activityTitle}>{label}</span>
                {subject && <span className={s.activitySubject}>{subject}</span>}
                {(status === 'failed' || status === 'cancelled') && <span className={s.activityState}>{statusText}</span>}
                <ChevronRight size={13} className={s.chevron} aria-hidden />
                {durationMs > 0 && status !== 'running' && <time className={s.toolDuration}>{duration(durationMs)}</time>}
            </button>
            {action}
        </div>
        <div id={id} hidden={!open} className={s.activityBody}>{open && children}</div>
    </div>
}

export function Output({ label, value, error }: { label: string; value: string; error?: boolean }) {
    const { t } = useTranslation('agent')
    if (!value) return null
    return <div className={s.output} data-error={error}>
        <div className={s.outputHead}>
            {label}
            <CopyButton value={value} label={t('activity.copy', { label })} />
        </div>
        <pre tabIndex={0} aria-label={label}>{value}</pre>
    </div>
}
