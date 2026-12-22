import { needsResponse, subRunStatus } from './agentTypes'
import type { AgentEventEnvelope, ApprovalDecision } from '@/types'
import type { ChatTurn, TimelineItem } from './agentTypes'

export function closeTrailingStreams(
    items: TimelineItem[],
    now: number,
    thoughtStartMap: Map<string, number>
): TimelineItem[] {
    return items.map((it) => {
        if (it.kind === 'thought' && it.streaming) {
            const started = thoughtStartMap.get(it.id) || now
            return { ...it, streaming: false, durationMs: Math.max(it.durationMs, now - started) }
        }
        if (it.kind === 'content' && it.streaming) {
            return { ...it, streaming: false }
        }
        return it
    })
}

function endActivity(items: TimelineItem[], status: 'failed' | 'cancelled'): TimelineItem[] {
    return items.map(item => {
        if (item.kind === 'ask_user' && item.status === 'waiting') {
            return { ...item, status: 'failed', cancelled: true }
        }
        if (item.kind === 'approval' && item.status === 'waiting') {
            return { ...item, status: 'cancelled' }
        }
        if (item.kind === 'subagent_run') {
            const pending = item.status === 'running' || item.status === 'awaiting_approval'
            return { ...item, status: pending ? status : item.status, children: endActivity(item.children, status) }
        }
        if (item.kind === 'exec' && item.status === 'running') return { ...item, status, exitCode: -1 }
        if (item.kind === 'tool' && item.status === 'running') return { ...item, status }
        if ((item.kind === 'thought' || item.kind === 'content') && item.streaming) return { ...item, streaming: false }
        return item
    })
}

export function applyRunEventToItems(
    items: TimelineItem[],
    ev: AgentEventEnvelope,
    thoughtStartMap: Map<string, number>
): TimelineItem[] {
    const p = ev.payload || {}
    const now = ev.ts || Date.now()

    switch (ev.type) {
        case 'reasoning_chunk': {
            const chunk = String(p.chunk || '')
            if (!chunk) return items
            const last = items[items.length - 1]
            if (last && last.kind === 'thought' && last.streaming) {
                const started = thoughtStartMap.get(last.id) || now
                return [
                    ...items.slice(0, -1),
                    { ...last, text: last.text + chunk, durationMs: now - started },
                ]
            }
            const id = `think_${ev.runId}_${p.turn ?? 0}_${items.length}`
            thoughtStartMap.set(id, now)
            return [
                ...closeTrailingStreams(items, now, thoughtStartMap),
                { kind: 'thought', id, title: 'Thinking', text: chunk, durationMs: 0, streaming: true },
            ]
        }

        case 'content_chunk': {
            const chunk = String(p.chunk || '')
            if (!chunk) return items
            const last = items[items.length - 1]
            if (last && last.kind === 'content' && last.streaming) {
                return [
                    ...items.slice(0, -1),
                    { ...last, text: last.text + chunk },
                ]
            }
            const closed = closeTrailingStreams(items, now, thoughtStartMap)
            return [
                ...closed,
                { kind: 'content', id: `content_${ev.runId}_${p.turn ?? 0}_${closed.length}`, text: chunk, streaming: true },
            ]
        }

        case 'tool_start': {
            const closed = closeTrailingStreams(items, now, thoughtStartMap)
            const stepId = String(p.stepId || '')
            const tool = String(p.tool || '')
            const title = String(p.title || tool)
            let parsedArgs: any = p.args
            if (typeof parsedArgs === 'string') {
                try {
                    parsedArgs = JSON.parse(parsedArgs)
                } catch {
                    /* keep raw string */
                }
            }

            if (tool === 'dispatch_task') {
                const agentId = String(parsedArgs?.agent_id || '')
                const task = String(parsedArgs?.task || '')
                return [
                    ...closed,
                    {
                        kind: 'subagent_run',
                        id: stepId,
                        subRunId: '',
                        agentId,
                        name: agentId,
                        host: '',
                        task,
                        status: 'running',
                        durationMs: 0,
                        startedAt: now,
                        children: [],
                    },
                ]
            }

            if (tool === 'ssh_exec' || tool === 'mysql_sql') {
                return [
                    ...closed,
                    {
                        kind: 'exec',
                        id: stepId,
                        sql: tool === 'mysql_sql',
                        command: String(parsedArgs?.command || parsedArgs?.sql || ''),
                        reason: String(parsedArgs?.reason || ''),
                        stdout: '',
                        stderr: '',
                        exitCode: 0,
                        durationMs: 0,
                        truncated: false,
                        status: 'running',
                    },
                ]
            }

            if (tool === 'update_plan' || tool === 'ask_user') {
                return closed
            }

            return [
                ...closed,
                {
                    kind: 'tool',
                    id: stepId,
                    tool,
                    title,
                    args: parsedArgs,
                    status: 'running',
                    durationMs: 0,
                },
            ]
        }

        case 'exec_output': {
            const stepId = String(p.stepId || '')
            const exitCode = typeof p.exitCode === 'number' ? p.exitCode : 0
            const nextStatus: 'completed' | 'failed' = exitCode === 0 ? 'completed' : 'failed'
            const idx = items.findIndex((it) => it.kind === 'exec' && it.id === stepId)
            if (idx === -1) {
                return [
                    ...items,
                    {
                        kind: 'exec',
                        id: stepId,
                        command: String(p.command || ''),
                        reason: '',
                        stdout: String(p.stdout || ''),
                        stderr: String(p.stderr || ''),
                        exitCode,
                        durationMs: Number(p.durationMs || 0),
                        truncated: Boolean(p.truncated),
                        status: nextStatus,
                    },
                ]
            }
            return items.map((it, i) =>
                i === idx && it.kind === 'exec'
                    ? {
                          ...it,
                          stdout: String(p.stdout || ''),
                          stderr: String(p.stderr || ''),
                          exitCode,
                          durationMs: Number(p.durationMs || 0),
                          truncated: Boolean(p.truncated),
                          status: nextStatus,
                      }
                    : it
            )
        }

        case 'approval_request': {
            const approvalId = String(p.approvalId || '')
            return [
                ...items,
                {
                    kind: 'approval',
                    id: approvalId,
                    approvalId,
                    stepId: String(p.stepId || ''),
                    approvalKind: p.kind ? String(p.kind) : undefined,
                    command: String(p.command || ''),
                    risk: String(p.risk || 'modify'),
                    reason: String(p.reason || ''),
                    filePath: p.filePath ? String(p.filePath) : undefined,
                    writeMode: p.writeMode ? String(p.writeMode) : undefined,
                    existed: typeof p.existed === 'boolean' ? p.existed : undefined,
                    bytes: typeof p.bytes === 'number' ? p.bytes : undefined,
                    preview: typeof p.preview === 'string' ? p.preview : undefined,
                    previewTruncated: Boolean(p.previewTruncated),
                    mainVerdict: p.mainVerdict ?? null,
                    canAlwaysAllow: Boolean(p.canAlwaysAllow),
                    status: 'waiting',
                    durationMs: 0,
                },
            ]
        }

        case 'approval_resolved': {
            const approvalId = String(p.approvalId || '')
            const stepId = String(p.stepId || '')
            const decision = p.decision as ApprovalDecision | undefined
            const by = String(p.by || '')
            const approved = decision === 'allow' || decision === 'always'
            const idx = items.findIndex((it) => it.kind === 'approval' && it.approvalId === approvalId)
            if (idx === -1) {
                return [
                    ...items,
                    {
                        kind: 'approval',
                        id: approvalId,
                        approvalId,
                        stepId,
                        command: '',
                        risk: 'modify',
                        reason: String(p.reason || ''),
                        mainVerdict: p.reason ?? null,
                        canAlwaysAllow: true,
                        decision,
                        by,
                        status: approved ? 'completed' : 'failed',
                        durationMs: 0,
                    },
                ]
            }
            return items.map((it, i) =>
                i === idx && it.kind === 'approval'
                    ? {
                          ...it,
                          decision,
                          by,
                          status: approved ? 'completed' : 'failed',
                      }
                    : it
            )
        }

        case 'plan_update': {
            const steps = Array.isArray(p.steps) ? p.steps : []
            const stepId = String(p.stepId || `plan_${ev.runId}`)
            const existingIdx = items.findIndex((it) => it.kind === 'plan')
            if (existingIdx !== -1) {
                return items.map((it, i) =>
                    i === existingIdx && it.kind === 'plan' ? { ...it, steps } : it
                )
            }
            return [...items, { kind: 'plan', id: stepId, steps }]
        }

        case 'ask_user': {
            const askId = String(p.askId || '')
            return [
                ...items,
                {
                    kind: 'ask_user',
                    id: askId,
                    askId,
                    stepId: String(p.stepId || ''),
                    questions: Array.isArray(p.questions) ? p.questions : [],
                    status: 'waiting',
                },
            ]
        }

        case 'ask_user_resolved': {
            const askId = String(p.askId || '')
            const cancelled = Boolean(p.cancelled)
            return items.map((it) =>
                it.kind === 'ask_user' && it.askId === askId
                    ? {
                          ...it,
                          answers: p.answers,
                          cancelled,
                          status: cancelled ? 'failed' : 'completed',
                      }
                    : it
            )
        }

        case 'tool_end': {
            const stepId = String(p.stepId || '')
            const tool = String(p.tool || '')
            const status = (p.status as any) || 'completed'
            const durationMs = Number(p.durationMs || 0)

            if (tool === 'dispatch_task') {
                let parsedReport: any = undefined
                try {
                    parsedReport = typeof p.result === 'string' ? JSON.parse(p.result) : p.result
                } catch {
                    /* ignore */
                }
                return items.map((it) =>
                    it.kind === 'subagent_run' && it.id === stepId
                        ? {
                              ...it,
                              status: subRunStatus(status, parsedReport),
                              durationMs,
                              report: parsedReport && parsedReport.summary !== undefined ? parsedReport : it.report,
                              error: status === 'failed' ? String(p.result || '') : it.error,
                          }
                        : it
                )
            }

            if (tool === 'ssh_exec' || tool === 'mysql_sql') {
                return items.map((it) =>
                    it.kind === 'exec' && it.id === stepId && it.status === 'running'
                        ? {
                              ...it,
                              status,
                              durationMs,
                              stderr: status !== 'completed' ? String(p.result || '') : it.stderr,
                              exitCode: status === 'completed' ? it.exitCode : -1,
                          }
                        : it
                )
            }

            return items.map((it) =>
                it.kind === 'tool' && it.id === stepId
                    ? {
                          ...it,
                          status,
                          durationMs,
                          observation: typeof p.result === 'string' ? p.result : undefined,
                          result: typeof p.result === 'string' ? undefined : p.result,
                      }
                    : it
            )
        }

        case 'run_end': {
            const closed = closeTrailingStreams(items, now, thoughtStartMap)
            return p.status === 'cancelled' || p.status === 'failed' ? endActivity(closed, p.status) : closed
        }

        default:
            return items
    }
}

export function applyAgentEventToTurns(
    turns: ChatTurn[],
    ev: AgentEventEnvelope,
    subRunToStepMap: Map<string, string>,
    thoughtStartMap: Map<string, number>
): ChatTurn[] {
    const lastIdx = turns.length - 1
    if (lastIdx < 0 || turns[lastIdx].role !== 'assistant') return turns
    const turn = turns[lastIdx]

    if (ev.type === 'subagent_link') {
        const stepId = String(ev.payload?.stepId || '')
        const subRunId = String(ev.payload?.subRunId || '')
        if (stepId && subRunId) {
            subRunToStepMap.set(subRunId, stepId)
        }
        const nextItems = turn.items.map((it) =>
            it.kind === 'subagent_run' && it.id === stepId
                ? {
                      ...it,
                      subRunId,
                      name: String(ev.payload?.name || it.name),
                      host: String(ev.payload?.host || it.host),
                      task: String(ev.payload?.task || it.task),
                  }
                : it
        )
        return [...turns.slice(0, -1), { ...turn, items: nextItems }]
    }

    if (ev.parentRunId) {
        const stepId = subRunToStepMap.get(ev.runId)
        if (!stepId) return turns
        const nextItems = turn.items.map((it) => {
            if (it.kind !== 'subagent_run' || it.id !== stepId) return it
            let nextChildren = applyRunEventToItems(it.children, ev, thoughtStartMap)
            // The final child message is the raw model report. Only the validated
            // dispatch result should be shown, just as when replaying saved steps.
            if (ev.type === 'run_end' && typeof ev.payload?.content === 'string') {
                const last = nextChildren[nextChildren.length - 1]
                if (last?.kind === 'content' && last.text.trim() === ev.payload.content.trim()) {
                    nextChildren = nextChildren.slice(0, -1)
                }
            }
            let nextStatus = it.status
            if (ev.type === 'approval_request') {
                nextStatus = 'awaiting_approval'
            } else if (ev.type === 'approval_resolved') {
                nextStatus = 'running'
            } else if (ev.type === 'run_end') {
                const s = String(ev.payload?.status || 'completed')
                if (s === 'cancelled' || s === 'failed') {
                    nextStatus = s
                }
            }
            return { ...it, status: nextStatus, children: nextChildren }
        })
        return [...turns.slice(0, -1), { ...turn, items: nextItems }]
    }

    const nextItems = applyRunEventToItems(turn.items, ev, thoughtStartMap)
    let nextStreaming = turn.streaming
    let nextError = turn.error
    let nextContent = turn.content

    if (ev.type === 'error') {
        nextError = String(ev.payload?.message || '执行异常')
    } else if (ev.type === 'run_end') {
        nextStreaming = false
        if (typeof ev.payload?.content === 'string') {
            nextContent = ev.payload.content
        } else {
            const lastContent = [...nextItems].reverse().find((it) => it.kind === 'content')
            if (lastContent && lastContent.kind === 'content') {
                nextContent = lastContent.text
            }
        }
    }

    return [
        ...turns.slice(0, -1),
        {
            ...turn,
            items: nextItems,
            streaming: nextStreaming,
            finishedAt: ev.type === 'run_end' ? ev.ts || Date.now() : turn.finishedAt,
            error: nextError,
            content: nextContent,
        },
    ]
}

export function hasWaitingApproval(turns: ChatTurn[]): boolean {
    return turns.some(turn => turn.items.some(needsResponse))
}
