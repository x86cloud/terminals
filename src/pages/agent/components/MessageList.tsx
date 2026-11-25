import { useEffect, useRef, useState } from 'react'
import { Button } from 'antd'
import { AlertCircle, ArrowDown, Bot, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ApprovalDecision, ChatTurn, TimelineItem } from '../agentTypes'
import AssistantMarkdown from './AssistantMarkdown'
import MessageActions from './MessageActions'
import ProcessAccordion from './ProcessAccordion'
import TimelineItemView from './TimelineItemView'
import UserMessage from './UserMessage'
import s from '../AgentPage.module.less'

function splitTurnItems(turn: ChatTurn) {
    const items = turn.items
    const pendingItems = items.filter(
        (it) =>
            (it.kind === 'approval' && it.status === 'waiting') ||
            (it.kind === 'ask_user' && it.status === 'waiting')
    )

    if (turn.streaming) {
        const lastItem = items[items.length - 1]
        const hasStreamingContent = lastItem && lastItem.kind === 'content' && lastItem.streaming
        if (hasStreamingContent) {
            const processItems = items.slice(0, -1).filter((it) => !pendingItems.includes(it))
            return {
                processItems,
                pendingItems,
                finalContent: lastItem.text,
                isContentStreaming: true,
            }
        }
        return {
            processItems: items.filter((it) => !pendingItems.includes(it) && it.kind !== 'content'),
            pendingItems,
            finalContent: '',
            isContentStreaming: false,
        }
    }

    // Completed turn
    let lastContentIdx = -1
    for (let i = items.length - 1; i >= 0; i--) {
        if (items[i].kind === 'content') {
            lastContentIdx = i
            break
        }
    }
    if (lastContentIdx !== -1) {
        const target = items[lastContentIdx]
        const processItems = items.filter((it, idx) => idx !== lastContentIdx && !pendingItems.includes(it))
        const finalContent =
            turn.content || (target.kind === 'content' ? target.text : '')
        return {
            processItems,
            pendingItems,
            finalContent,
            isContentStreaming: false,
        }
    }

    const processItems = items.filter((it) => !pendingItems.includes(it))
    return {
        processItems,
        pendingItems,
        finalContent: turn.content || '',
        isContentStreaming: false,
    }
}

interface Props {
    turns: ChatTurn[]
    streaming: boolean
    onSelectStarter: (prompt: string) => void
    onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>
    onRespondAskUser: (askId: string, answers: Record<string, any>) => Promise<void>
    onRetryTurn: (turnId: string) => void
}

export default function MessageList({
    turns,
    streaming,
    onSelectStarter,
    onRespondApproval,
    onRespondAskUser,
    onRetryTurn,
}: Props) {
    const { t } = useTranslation('agent')
    const scrollRef = useRef<HTMLDivElement>(null)
    const stickBottomRef = useRef(true)
    const [showScrollBtn, setShowScrollBtn] = useState(false)

    const startersRaw = t('empty.starters', { returnObjects: true })
    const starters = Array.isArray(startersRaw) ? (startersRaw as string[]) : []

    const handleScroll = () => {
        const el = scrollRef.current
        if (!el) return
        const dist = el.scrollHeight - el.scrollTop - el.clientHeight
        const nearBottom = dist < 72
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
            behavior: smooth ? 'smooth' : 'auto',
        })
    }

    useEffect(() => {
        if (stickBottomRef.current) {
            scrollToBottom(false)
        }
    }, [turns, streaming])

    if (turns.length === 0) {
        return null
    }

    return (
        <>
            <div ref={scrollRef} className={s.scrollArea} onScroll={handleScroll}>
                <div className={s.streamInner}>
                        {turns.map((turn, idx) => {
                            if (turn.role === 'user') {
                                return <UserMessage key={turn.id} content={turn.content} />
                            }
                            let userQuestion = ''
                            for (let j = idx - 1; j >= 0; j--) {
                                if (turns[j].role === 'user') {
                                    userQuestion = turns[j].content
                                    break
                                }
                            }
                            const copyContent =
                                turn.content ||
                                [...turn.items]
                                    .reverse()
                                    .find((it) => it.kind === 'content')?.text ||
                                ''

                            const { processItems, pendingItems, finalContent, isContentStreaming } =
                                splitTurnItems(turn)

                            return (
                                <div key={turn.id} className={s.assistantRow}>
                                    {processItems.length > 0 && (
                                        <ProcessAccordion
                                            items={processItems}
                                            streaming={turn.streaming}
                                            onRespondApproval={onRespondApproval}
                                            onRespondAskUser={onRespondAskUser}
                                        />
                                    )}

                                    {pendingItems.map((item) => (
                                        <TimelineItemView
                                            key={item.id}
                                            item={item}
                                            onRespondApproval={onRespondApproval}
                                            onRespondAskUser={onRespondAskUser}
                                        />
                                    ))}

                                    {finalContent ? (
                                        <AssistantMarkdown
                                            content={finalContent}
                                            streaming={isContentStreaming}
                                        />
                                    ) : turn.streaming && processItems.length === 0 ? (
                                        <div className={s.toolLineHead} style={{ cursor: 'default' }}>
                                            <Loader2 size={13} className={s.spin} />
                                            <span>{t('stream.planning')}</span>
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
                                            content={copyContent}
                                            userQuestion={userQuestion}
                                            onRetry={
                                                !streaming ? () => onRetryTurn(turn.id) : undefined
                                            }
                                        />
                                    )}
                                </div>
                            )
                        })}

                        <div
                            className={`${s.streamingSpacer} ${streaming ? s.streamingSpacerActive : ''}`}
                            aria-hidden="true"
                        />
                    </div>
            </div>

            {showScrollBtn && (
                <Button
                    shape="circle"
                    size="small"
                    className={s.scrollBottomBtn}
                    icon={<ArrowDown size={14} />}
                    onClick={() => scrollToBottom(true)}
                />
            )}
        </>
    )
}
