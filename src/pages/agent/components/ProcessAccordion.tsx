import { useEffect, useId, useState } from 'react'
import { AlertCircle, ChevronRight, Files } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ApprovalDecision, TimelineItem } from '../agentTypes'
import { Activity, duration } from './Activity'
import TimelineItemView from './TimelineItemView'
import s from '../AgentPage.module.less'

interface Props {
    items: TimelineItem[]
    streaming?: boolean
    active?: boolean
    startedAt: number
    finishedAt?: number
    onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>
    onRespondAskUser: (askId: string, answers: Record<string, any>) => Promise<void>
}

function Elapsed({ startedAt, active }: { startedAt: number; active: boolean }) {
    const [now, setNow] = useState(Date.now)
    useEffect(() => {
        if (!active) return
        const interval = window.setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(interval)
    }, [active])
    const seconds = Math.floor((now - startedAt) / 1000)
    return seconds > 0 ? <time className={s.processTime}>{duration(seconds * 1000)}</time> : null
}

function failed(item: TimelineItem): boolean {
    if (item.kind === 'exec') return item.status === 'failed' || (item.status === 'completed' && item.exitCode !== 0)
    if (item.kind === 'subagent_run') return item.status === 'failed' || !!item.error || item.children.some(failed)
    return item.kind === 'tool' && (item.status === 'failed' || !!item.error)
}

// Only group adjacent, successful file reads. Keep writes, failures and requests in place.
function groupReads(items: TimelineItem[]) {
    const groups: TimelineItem[][] = []
    const read = (item?: TimelineItem) => item?.kind === 'tool' && item.status === 'completed' &&
        !item.error && (item.tool === 'local_read' || item.tool === 'wiki_read')
    for (const item of items) {
        const last = groups[groups.length - 1]
        if (read(item) && read(last?.[0])) last.push(item)
        else groups.push([item])
    }
    return groups
}

export default function ProcessAccordion({ items, streaming, active = true, startedAt, finishedAt, ...callbacks }: Props) {
    const { t } = useTranslation('agent')
    const id = useId()
    const [expanded, setExpanded] = useState<boolean>()
    const errors = items.filter(failed).length
    const partial = items.some(item => item.kind === 'subagent_run' && item.status === 'partial')
    const single = items.length === 1 && items[0].kind !== 'content'
    const open = single || (expanded ?? (!!streaming || errors > 0 || partial))
    const renderItem = (item: TimelineItem) =>
        <TimelineItemView key={item.id} item={item} active={active} {...callbacks} />
    if (!items.length) return null

    const calls = items.filter(i => i.kind === 'tool' || i.kind === 'exec' || i.kind === 'subagent_run').length
    const elapsed = finishedAt && duration(finishedAt - startedAt)
    const label = streaming ? t('process.titleRunning') : elapsed ?
        t('activity.worked', { duration: elapsed }) : t('process.titleDone')

    return <div className={s.processAccordion} data-single={single}>
        {!single && <button type="button" className={s.processHead} aria-expanded={open} aria-controls={id}
            onClick={() => setExpanded(!open)}>
            {streaming && <span className={s.pulse} aria-hidden />}
            <span className={streaming ? s.liveLabel : undefined}>{label}</span>
            {streaming && <Elapsed startedAt={startedAt} active={active} />}
            {calls > 0 && <span className={s.processMeta}>· {t('activity.calls', { count: calls })}</span>}
            {partial && <span className={s.statusPill + ' ' + s.partial}>{t('subRun.partial')}</span>}
            {errors > 0 && <span className={s.failedCount}><AlertCircle size={13} />{t('activity.failures', { count: errors })}</span>}
            <ChevronRight size={14} className={s.chevron} />
        </button>}
        <div id={id} hidden={!open}>
            {open && <div className={s.processBody} onClickCapture={event => {
                // Keep explicitly opened details visible when the answer finishes.
                if ((event.target as Element).closest('button[aria-expanded="false"]')) setExpanded(true)
            }}>
                {groupReads(items).flatMap(group => group.length < 3 ? group.map(renderItem) :
                    <Activity key={'reads-' + group[0].id} icon={Files} label={t('activity.reads', { count: group.length })}>
                        {group.map(renderItem)}
                    </Activity>
                )}
            </div>}
        </div>
    </div>
}
