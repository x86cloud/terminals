import React, { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { AlertCircle, ArrowDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { needsResponse, type ApprovalDecision, type ChatTurn } from '../agentTypes'
import AssistantMarkdown from './AssistantMarkdown'
import MessageActions from './MessageActions'
import ProcessAccordion from './ProcessAccordion'
import TimelineItemView from './TimelineItemView'
import UserMessage from './UserMessage'
import s from '../AgentPage.module.less'

function splitTurnItems(turn: ChatTurn) {
    const items = turn.items
    const pendingItems = items.filter(needsResponse)
    const last = items[items.length - 1]
    // A progress message stays in the timeline when the next tool starts.
    const answer = last?.kind === 'content' ? last : undefined
    const finalContent = turn.streaming ? answer?.text : turn.content || answer?.text
    const processItems = items.filter(item =>
        !pendingItems.includes(item) && item !== answer &&
        !(item.kind === 'content' && item.text === finalContent) &&
        !(item.kind === 'thought' && !item.streaming && !item.text.trim())
    )
    return { processItems, pendingItems, finalContent, isContentStreaming: !!turn.streaming && !!answer?.streaming }
}

interface Props {
    turns: ChatTurn[]
    streaming: boolean
    active?: boolean
    onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>
    onRespondAskUser: (askId: string, answers: Record<string, any>) => Promise<void>
    onRetryTurn: (turnId: string) => void
}

const MemoUserMessage = React.memo(UserMessage)

const AssistantTurnRow = React.memo(function AssistantTurnRow({
    turn,
    userQuestion,
    globalStreaming,
    active,
    onRespondApproval,
    onRespondAskUser,
    onRetryTurn,
}: {
    turn: ChatTurn
    userQuestion: string
    globalStreaming: boolean
    active: boolean
    onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>
    onRespondAskUser: (askId: string, answers: Record<string, any>) => Promise<void>
    onRetryTurn: (turnId: string) => void
}) {
    const { t } = useTranslation('agent')
    const { processItems, pendingItems, finalContent, isContentStreaming } = splitTurnItems(turn)

    return (
        <div className={s.assistantRow}>
            {processItems.length > 0 && (
                <ProcessAccordion
                    items={processItems}
                    startedAt={turn.createdAt}
                    finishedAt={turn.finishedAt}
                    streaming={turn.streaming}
                    active={active}
                    onRespondApproval={onRespondApproval}
                    onRespondAskUser={onRespondAskUser}
                />
            )}

            {pendingItems.map((item) => (
                <TimelineItemView
                    key={item.id}
                    item={item}
                    active={active}
                    onRespondApproval={onRespondApproval}
                    onRespondAskUser={onRespondAskUser}
                />
            ))}

            {finalContent ? (
                <AssistantMarkdown content={finalContent} streaming={isContentStreaming} />
            ) : turn.streaming && !processItems.length && !pendingItems.length ? (
                <div role="status" className={s.planning}>
                    <span className={s.pulse} aria-hidden />
                    <span className={s.liveLabel}>{t('stream.planning')}</span>
                </div>
            ) : null}

            {turn.error && (
                <div className={s.turnError}>
                    <AlertCircle size={14} style={{ flexShrink: 0 }} />
                    <span>{turn.error}</span>
                </div>
            )}

            {!turn.streaming && (
                <MessageActions
                    content={finalContent || ''}
                    userQuestion={userQuestion}
                    onRetry={!globalStreaming ? () => onRetryTurn(turn.id) : undefined}
                />
            )}
        </div>
    )
})

export default function MessageList({
    turns,
    streaming,
    active = true,
    onRespondApproval,
    onRespondAskUser,
    onRetryTurn,
}: Props) {
    const { t } = useTranslation('agent')
    const scrollRef = useRef<HTMLDivElement>(null)
    const innerRef = useRef<HTMLDivElement>(null)
    const stickBottomRef = useRef(true)
    const [showScrollBtn, setShowScrollBtn] = useState(false)

    const lastUser = useRef<string | undefined>(undefined)
    const handleScroll = () => {
        const el = scrollRef.current
        if (!el) return
        const dist = el.scrollHeight - el.scrollTop - el.clientHeight
        const nearBottom = dist < 32
        stickBottomRef.current = nearBottom
        setShowScrollBtn(!nearBottom && turns.length > 0)
    }

    const scrollToBottom = (smooth = true) => {
        const el = scrollRef.current
        if (!el) return
        stickBottomRef.current = true
        setShowScrollBtn(false)
        el.scrollTo({
            top: el.scrollHeight,
            behavior: smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto',
        })
    }

    useLayoutEffect(() => {
        if (!active) return
        const userId = [...turns].reverse().find(turn => turn.role === 'user')?.id
        if (lastUser.current !== userId || stickBottomRef.current) scrollToBottom(false)
        lastUser.current = userId
    }, [turns, streaming, active])

    useLayoutEffect(() => {
        const scroller = scrollRef.current
        const inner = innerRef.current
        if (!active || !scroller || !inner) return
        const observer = new ResizeObserver(() => {
            if (stickBottomRef.current) scroller.scrollTop = scroller.scrollHeight
            else handleScroll()
        })
        observer.observe(scroller)
        observer.observe(inner)
        return () => observer.disconnect()
    }, [active, turns.length])

    if (turns.length === 0) {
        return null
    }

    return (
        <div className={s.transcript}>
            <div data-transcript ref={scrollRef} className={s.scrollArea} onScroll={handleScroll}>
                <div ref={innerRef} className={s.streamInner} onClickCapture={event => {
                    if ((event.target as Element).closest('button[aria-expanded]')) stickBottomRef.current = false
                }}>
                    {turns.map((turn, idx) => {
                        if (turn.role === 'user') {
                            return <MemoUserMessage key={turn.id} content={turn.content} images={turn.images} />
                        }
                        let userQuestion = ''
                        for (let j = idx - 1; j >= 0; j--) {
                            if (turns[j].role === 'user') {
                                userQuestion = turns[j].content
                                break
                            }
                        }
                        return (
                            <AssistantTurnRow
                                key={turn.id}
                                turn={turn}
                                userQuestion={userQuestion}
                                globalStreaming={streaming}
                                active={active}
                                onRespondApproval={onRespondApproval}
                                onRespondAskUser={onRespondAskUser}
                                onRetryTurn={onRetryTurn}
                            />
                        )
                    })}
                </div>
            </div>

            {showScrollBtn && (
                <Button
                    size="sm"
                    aria-label={t('activity.bottom')}
                    title={t('activity.bottom')}
                    className={s.scrollBottomBtn}
                    icon={<ArrowDown size={14} />}
                    onClick={() => scrollToBottom(true)}
                />
            )}
        </div>
    )
}
