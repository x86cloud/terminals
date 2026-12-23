import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/components/ui'
import { API, subscribe } from '@/api'
import type {
    AgentEventEnvelope,
    AgentMode,
    AgentSessionRecord,
    AppSettings,
    ApprovalDecision,
} from '@/types'
import { ChatTurn, stepNodesToTimeline } from './agentTypes'
import { applyAgentEventToTurns, hasWaitingApproval } from './agentEventReducer'
import { useSubAgents } from './useSubAgents'

function errMsg(err: unknown): string {
    return typeof err === 'string' ? err : err instanceof Error ? err.message : String(err)
}

function extractMentions(text: string): string[] {
    const out: string[] = []
    const seen = new Set<string>()
    for (const m of text.matchAll(/@([^\s@]+)/g)) {
        if (m[1] && !seen.has(m[1])) {
            seen.add(m[1])
            out.push(m[1])
        }
    }
    return out
}

export function useAgentStream(
    settings: AppSettings,
    onAwaitingApprovalChange?: (waiting: boolean) => void,
    active = true
) {
    const [conversationId, setConversationId] = useState<string | null>(null)
    const [turns, setTurns] = useState<ChatTurn[]>([])
    const [streaming, setStreaming] = useState(false)
    const [mode, setMode] = useState<AgentMode>('default')
    const [modelId, setModelId] = useState<string>(settings.activeModelId || '')
    const [workspaceDir, setWorkspaceDir] = useState<string>('')
    const [conversations, setConversations] = useState<AgentSessionRecord[]>([])

    const activeConvRef = useRef<string | null>(null)
    const activeRunIdRef = useRef<string | null>(null)
    const pendingNewConvRef = useRef<boolean>(false)
    const stoppingRef = useRef<boolean>(false)
    const stopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const streamingRef = useRef<boolean>(false)
    const loadSeqRef = useRef<number>(0)
    const subRunToStepRef = useRef<Map<string, string>>(new Map())
    const thoughtStartsRef = useRef<Map<string, number>>(new Map())
    const pendingEventsRef = useRef<AgentEventEnvelope[]>([])
    const rafIdRef = useRef<number | null>(null)

    const clearStopFallback = useCallback(() => {
        if (stopTimeoutRef.current !== null) {
            clearTimeout(stopTimeoutRef.current)
            stopTimeoutRef.current = null
        }
        stoppingRef.current = false
    }, [])

    const { subagents, refreshSubagents, toggleSubagent, handleSubagentEvent } =
        useSubAgents(active)

    useEffect(() => {
        activeConvRef.current = conversationId
    }, [conversationId])

    useEffect(() => {
        streamingRef.current = streaming
    }, [streaming])

    useEffect(() => {
        if (!modelId && settings.activeModelId) {
            setModelId(settings.activeModelId)
        }
    }, [settings.activeModelId, modelId])

    const awaitingApproval = useMemo(() => hasWaitingApproval(turns), [turns])
    useEffect(() => {
        onAwaitingApprovalChange?.(awaitingApproval)
    }, [awaitingApproval, onAwaitingApprovalChange])

    const refreshConversations = useCallback(async () => {
        try {
            const list = await API.agentListConversations()
            setConversations(list || [])
        } catch {
            /* ignore */
        }
    }, [])

    useEffect(() => {
        void refreshConversations()
    }, [refreshConversations])

    const flushPendingEvents = useCallback(() => {
        if (rafIdRef.current !== null) {
            cancelAnimationFrame(rafIdRef.current)
            rafIdRef.current = null
        }
        const batch = pendingEventsRef.current
        if (batch.length === 0) return
        pendingEventsRef.current = []
        setTurns((prev) =>
            batch.reduce(
                (acc, item) =>
                    applyAgentEventToTurns(
                        acc,
                        item,
                        subRunToStepRef.current,
                        thoughtStartsRef.current
                    ),
                prev
            )
        )
    }, [])

    useEffect(() => {
        const unsubAgent = subscribe('agent:event', (ev: AgentEventEnvelope) => {
            if (!ev || !ev.type) return
            if (handleSubagentEvent(ev)) return

            // Handle race where run_start arrives before agentChatSend resolves
            if (
                ev.type === 'run_start' &&
                !ev.parentRunId &&
                pendingNewConvRef.current &&
                streamingRef.current &&
                !activeConvRef.current
            ) {
                activeConvRef.current = ev.conversationId
                activeRunIdRef.current = ev.runId
                pendingNewConvRef.current = false
                setConversationId(ev.conversationId)
            } else if (
                ev.type === 'run_start' &&
                !ev.parentRunId &&
                !pendingNewConvRef.current &&
                streamingRef.current &&
                activeConvRef.current === ev.conversationId &&
                !activeRunIdRef.current
            ) {
                activeRunIdRef.current = ev.runId
            }

            if (!activeConvRef.current || ev.conversationId !== activeConvRef.current) {
                return
            }

            // Ignore stale events from previous runs
            if (activeRunIdRef.current) {
                if (ev.parentRunId) {
                    if (ev.parentRunId !== activeRunIdRef.current) return
                } else if (ev.runId && ev.runId !== activeRunIdRef.current) {
                    return
                }
            }

            if (ev.type === 'reasoning_chunk' || ev.type === 'content_chunk') {
                pendingEventsRef.current.push(ev)
                if (rafIdRef.current === null) {
                    rafIdRef.current = requestAnimationFrame(() => {
                        rafIdRef.current = null
                        flushPendingEvents()
                    })
                }
                return
            }

            // Flush queued chunks + non-chunk transition synchronously in a single state update
            pendingEventsRef.current.push(ev)
            flushPendingEvents()

            if (ev.type === 'run_end' && !ev.parentRunId) {
                clearStopFallback()
                setStreaming(false)
                streamingRef.current = false
                activeRunIdRef.current = null
                void refreshConversations()
            }
        })

        return () => {
            unsubAgent()
            clearStopFallback()
            if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current)
                rafIdRef.current = null
            }
            pendingEventsRef.current = []
        }
    }, [handleSubagentEvent, flushPendingEvents, refreshConversations, clearStopFallback])

    const sendMessage = useCallback(
        async (
            rawText: string,
            mentions: string[] = [],
            images: string[] = [],
            trimLastTurnsCount = 0
        ) => {
            const text = rawText.trim()
            const targetModelId = modelId || settings.activeModelId || ''
            const activeModel = (settings.aiModels || []).find((m) => m.id === targetModelId) || (settings.aiModels || [])[0]
            const multimodalEnabled = activeModel
                ? !!activeModel.enableMultimodal
                : !!settings.aiEnableMultimodal
            const effectiveImages = multimodalEnabled ? images : []
            if ((!text && effectiveImages.length === 0) || streamingRef.current || stoppingRef.current) return

            const now = Date.now()
            const userTurn: ChatTurn = {
                id: `user_${now}`,
                role: 'user',
                content: text,
                images: effectiveImages.length > 0 ? effectiveImages : undefined,
                items: [],
                createdAt: now,
            }
            const assistantTurn: ChatTurn = {
                id: `assistant_${now}`,
                role: 'assistant',
                content: '',
                items: [],
                streaming: true,
                createdAt: now + 1,
            }

            pendingEventsRef.current = []
            if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current)
                rafIdRef.current = null
            }
            subRunToStepRef.current.clear()
            thoughtStartsRef.current.clear()
            activeRunIdRef.current = null
            setTurns((prev) => {
                const base = trimLastTurnsCount > 0 ? prev.slice(0, Math.max(0, prev.length - trimLastTurnsCount)) : prev
                return [...base, userTurn, assistantTurn]
            })
            setStreaming(true)
            streamingRef.current = true
            pendingNewConvRef.current = !activeConvRef.current

            try {
                const res = await API.agentChatSend({
                    conversationId: activeConvRef.current,
                    text,
                    images: effectiveImages,
                    modelId: modelId || settings.activeModelId || undefined,
                    mode,
                    workspaceDir,
                    mentions,
                })
                activeConvRef.current = res.conversationId
                activeRunIdRef.current = res.runId
                pendingNewConvRef.current = false
                setConversationId(res.conversationId)
            } catch (err) {
                const msg = errMsg(err)
                pendingNewConvRef.current = false
                activeRunIdRef.current = null
                setStreaming(false)
                streamingRef.current = false
                setTurns((prev) => {
                    const lastIdx = prev.length - 1
                    if (lastIdx < 0) return prev
                    return [
                        ...prev.slice(0, -1),
                        { ...prev[lastIdx], streaming: false, error: msg },
                    ]
                })
            }
        },
        [modelId, mode, workspaceDir, settings.activeModelId, settings.aiModels, settings.aiEnableMultimodal]
    )

    const stopRun = useCallback(async () => {
        const cid = activeConvRef.current
        const rid = activeRunIdRef.current
        if (!cid) return
        stoppingRef.current = true
        if (stopTimeoutRef.current !== null) {
            clearTimeout(stopTimeoutRef.current)
            stopTimeoutRef.current = null
        }
        try {
            await API.agentStop(cid)
            // Fallback cleanup if backend run_end event never arrives
            stopTimeoutRef.current = setTimeout(() => {
                stopTimeoutRef.current = null
                if (activeConvRef.current === cid && activeRunIdRef.current === rid && streamingRef.current) {
                    stoppingRef.current = false
                    activeRunIdRef.current = null
                    setStreaming(false)
                    streamingRef.current = false
                    setTurns((prev) => {
                        const lastIdx = prev.length - 1
                        if (lastIdx < 0 || prev[lastIdx].role !== 'assistant') return prev
                        const last = prev[lastIdx]
                        return [
                            ...prev.slice(0, -1),
                            {
                                ...last,
                                streaming: false,
                                finishedAt: last.finishedAt || Date.now(),
                            },
                        ]
                    })
                    void refreshConversations()
                } else {
                    stoppingRef.current = false
                }
            }, 4000)
        } catch (err) {
            stoppingRef.current = false
            toast.error(errMsg(err))
        }
    }, [refreshConversations])

    const respondApproval = useCallback(
        async (approvalId: string, decision: ApprovalDecision) => {
            try {
                await API.agentApprovalRespond(approvalId, decision)
            } catch (err) {
                toast.error(errMsg(err))
            }
        },
        []
    )

    const respondAskUser = useCallback(async (askId: string, answers: any) => {
        try {
            await API.agentAskUserRespond(askId, answers)
        } catch (err) {
            toast.error(errMsg(err))
        }
    }, [])

    const newConversation = useCallback(() => {
        if (streamingRef.current && activeConvRef.current) {
            stoppingRef.current = true
            void API.agentStop(activeConvRef.current).catch(() => {})
        }
        clearStopFallback()
        loadSeqRef.current += 1
        pendingEventsRef.current = []
        if (rafIdRef.current !== null) {
            cancelAnimationFrame(rafIdRef.current)
            rafIdRef.current = null
        }
        activeConvRef.current = null
        activeRunIdRef.current = null
        pendingNewConvRef.current = false
        streamingRef.current = false
        subRunToStepRef.current.clear()
        thoughtStartsRef.current.clear()
        setConversationId(null)
        setTurns([])
        setStreaming(false)
        setWorkspaceDir('')
    }, [clearStopFallback])

    const updateWorkspaceDir = useCallback(async (dir: string) => {
        const clean = dir.trim()
        const cid = activeConvRef.current
        setWorkspaceDir(clean)
        if (cid) {
            try {
                await API.agentUpdateConversationWorkspace(cid, clean)
                setConversations((prev) =>
                    prev.map((c) => (c.id === cid ? { ...c, workspaceDir: clean } : c))
                )
            } catch (err) {
                toast.error(errMsg(err))
            }
        }
    }, [])

    const loadConversation = useCallback(async (cid: string) => {
        const seq = ++loadSeqRef.current
        if (streamingRef.current && activeConvRef.current) {
            stoppingRef.current = true
            void API.agentStop(activeConvRef.current).catch(() => {})
        }
        try {
            const detail = await API.agentGetConversation(cid)
            if (seq !== loadSeqRef.current) return
            clearStopFallback()
            pendingEventsRef.current = []
            if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current)
                rafIdRef.current = null
            }
            activeConvRef.current = detail.session.id
            activeRunIdRef.current = null
            pendingNewConvRef.current = false
            streamingRef.current = false
            subRunToStepRef.current.clear()
            thoughtStartsRef.current.clear()
            setConversationId(detail.session.id)
            setMode(detail.session.mode === 'planning' ? 'planning' : 'default')
            if (detail.session.modelId) {
                setModelId(detail.session.modelId)
            }
            setWorkspaceDir(detail.session.workspaceDir || '')
            const loadedTurns: ChatTurn[] = detail.messages.map((m) => {
                const items = m.role === 'assistant' ? stepNodesToTimeline(m.steps || []) : []
                if (m.role === 'assistant' && m.content) {
                    items.push({
                        kind: 'content',
                        id: `final_${m.id}`,
                        text: m.content,
                        streaming: false,
                    })
                }
                return {
                    id: m.id,
                    role: m.role === 'user' ? 'user' : 'assistant',
                    content: m.content,
                    images: m.images && m.images.length > 0 ? m.images : undefined,
                    items,
                    streaming: false,
                    createdAt: m.createdAt,
                }
            })
            setTurns(loadedTurns)
            setStreaming(false)
        } catch (err) {
            if (seq !== loadSeqRef.current) return
            clearStopFallback()
            toast.error(errMsg(err))
        }
    }, [clearStopFallback])

    const renameConversation = useCallback(
        async (cid: string, title: string) => {
            try {
                await API.agentRenameConversation(cid, title)
                await refreshConversations()
            } catch (err) {
                toast.error(errMsg(err))
            }
        },
        [refreshConversations]
    )

    const deleteConversation = useCallback(
        async (cid: string) => {
            try {
                await API.agentDeleteConversation(cid)
                if (activeConvRef.current === cid) {
                    clearStopFallback()
                    pendingEventsRef.current = []
                    activeConvRef.current = null
                    activeRunIdRef.current = null
                    pendingNewConvRef.current = false
                    streamingRef.current = false
                    subRunToStepRef.current.clear()
                    thoughtStartsRef.current.clear()
                    setConversationId(null)
                    setTurns([])
                    setStreaming(false)
                    setWorkspaceDir('')
                }
                await refreshConversations()
            } catch (err) {
                toast.error(errMsg(err))
            }
        },
        [refreshConversations, clearStopFallback]
    )

    const retryFromTurn = useCallback(
        (assistantTurnId: string) => {
            if (streamingRef.current || stoppingRef.current) return
            const idx = turns.findIndex((t) => t.id === assistantTurnId)
            if (idx <= 0) return
            for (let i = idx - 1; i >= 0; i--) {
                if (turns[i].role === 'user') {
                    const text = turns[i].content
                    const imgs = turns[i].images ?? []
                    // Note: backend agentChatSend currently has no replace-turn endpoint;
                    // trim the failed UI turn pair atomically when retrying from the tail.
                    const trimCount = idx === turns.length - 1 ? turns.length - i : 0
                    void sendMessage(text, extractMentions(text), imgs, trimCount)
                    return
                }
            }
        },
        [turns, sendMessage]
    )

    return {
        conversationId,
        turns,
        streaming,
        awaitingApproval,
        mode,
        setMode,
        modelId,
        setModelId,
        workspaceDir,
        updateWorkspaceDir,
        subagents,
        conversations,
        refreshSubagents,
        refreshConversations,
        sendMessage,
        stopRun,
        respondApproval,
        respondAskUser,
        toggleSubagent,
        newConversation,
        loadConversation,
        renameConversation,
        deleteConversation,
        retryFromTurn,
    }
}
