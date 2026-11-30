import { useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronRight, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ApprovalDecision, TimelineItem } from '../agentTypes'
import TimelineItemView from './TimelineItemView'
import s from '../AgentPage.module.less'

interface Props {
    items: TimelineItem[]
    streaming?: boolean
    active?: boolean
    onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>
    onRespondAskUser: (askId: string, answers: Record<string, any>) => Promise<void>
}

export default function ProcessAccordion({
    items,
    streaming,
    active = true,
    onRespondApproval,
    onRespondAskUser,
}: Props) {
    const { t } = useTranslation('agent')
    const [userExpanded, setUserExpanded] = useState<boolean | null>(null)

    if (items.length === 0) return null

    const isOpen = userExpanded !== null ? userExpanded : Boolean(streaming)

    const totalDurationMs = items.reduce((acc, it) => {
        if ('durationMs' in it && typeof it.durationMs === 'number') {
            return acc + it.durationMs
        }
        return acc
    }, 0)
    const durationText = totalDurationMs > 0 ? `${(totalDurationMs / 1000).toFixed(1)}s` : ''

    const hasError = items.some((it) => {
        if (it.kind === 'tool' && (it.status === 'failed' || it.error)) return true
        if (it.kind === 'exec' && (it.status === 'failed' || it.exitCode !== 0)) return true
        if (it.kind === 'subagent_run' && (it.status === 'failed' || it.error)) return true
        return false
    })

    const isRunning =
        Boolean(streaming) || items.some((it) => 'status' in it && it.status === 'running')

    const stepLabel = t('process.steps', {
        count: items.length,
        defaultValue: `${items.length} 个步骤`,
    })

    const title = isRunning
        ? t('process.titleRunning', '正在思考与执行...')
        : t('process.titleDone', '思考与执行过程')

    return (
        <div className={s.processAccordion}>
            <div
                className={s.processHead}
                onClick={() => setUserExpanded(!isOpen)}
                role="button"
                tabIndex={0}
            >
                <div className={s.processHeadLeft}>
                    <ChevronRight
                        size={13}
                        className={`${s.processChevron}${isOpen ? ' ' + s.open : ''}`}
                    />
                    {isRunning ? (
                        <Loader2 size={13} className={s.spin} style={{ color: 'var(--accent)' }} />
                    ) : hasError ? (
                        <AlertCircle size={13} style={{ color: 'var(--danger)' }} />
                    ) : (
                        <CheckCircle2 size={13} style={{ color: 'var(--ok)' }} />
                    )}
                    <span className={s.processTitle}>{title}</span>
                    <span className={s.processBadge}>{stepLabel}</span>
                    {durationText && <span className={s.processDuration}>{durationText}</span>}
                </div>
                <div className={s.processHeadRight}>
                    <span>
                        {isOpen
                            ? t('process.hideDetails', '收起详情')
                            : t('process.viewDetails', '展开查看')}
                    </span>
                </div>
            </div>

            {isOpen && (
                <div className={s.processBody}>
                    {items.map((item) => (
                        <TimelineItemView
                            key={item.id}
                            item={item}
                            active={active}
                            onRespondApproval={onRespondApproval}
                            onRespondAskUser={onRespondAskUser}
                        />
                    ))}
                </div>
            )}
        </div>
    )
}
