import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/components/ui'
import { API, subscribe } from '@/api'
import { useSession } from '@/contexts/SessionContext'
import type { AgentEventEnvelope, SubAgentInfo } from '@/types'

export function useSubAgents(active = true) {
    const { sessions, tools } = useSession()
    const sshSessionSig = useMemo(
        () => sessions.ssh.map((s) => `${s.id}:${s.connected}`).join('|'),
        [sessions.ssh]
    )
    const mysqlSessionSig = useMemo(
        () => sessions.mysql.map((s) => `${s.id}:${s.connected}`).join('|'),
        [sessions.mysql]
    )

    const [subagents, setSubagents] = useState<SubAgentInfo[]>([])
    const subagentsRef = useRef<SubAgentInfo[]>(subagents)
    subagentsRef.current = subagents

    const isAgentActive = active && tools.agent.active

    const refreshSubagents = useCallback(async () => {
        try {
            const list = await API.agentListSubagents()
            setSubagents(list || [])
        } catch {
            /* ignore */
        }
    }, [])

    useEffect(() => {
        void refreshSubagents()
    }, [sshSessionSig, mysqlSessionSig, isAgentActive, refreshSubagents])

    useEffect(() => {
        if (!isAgentActive) return
        const onFocus = () => {
            if (!document.hidden) void refreshSubagents()
        }
        window.addEventListener('focus', onFocus)
        const timer = window.setInterval(() => {
            if (!document.hidden) void refreshSubagents()
        }, 30000)
        return () => {
            window.removeEventListener('focus', onFocus)
            window.clearInterval(timer)
        }
    }, [isAgentActive, refreshSubagents])

    useEffect(() => {
        const unsubSshDc = subscribe('ssh:disconnected', () => {
            void refreshSubagents()
        })
        const unsubSessClosed = subscribe('session:closed', () => {
            void refreshSubagents()
        })
        return () => {
            unsubSshDc()
            unsubSessClosed()
        }
    }, [refreshSubagents])

    const handleSubagentEvent = useCallback(
        (ev: AgentEventEnvelope): boolean => {
            if (ev.type === 'subagents_sync') {
                if (Array.isArray(ev.payload?.subagents)) {
                    setSubagents(ev.payload.subagents as SubAgentInfo[])
                }
                return true
            }

            if (ev.type === 'subagent_status') {
                const aid = String(ev.payload?.agentId || ev.agentId || '')
                const nextStatus = String(ev.payload?.status || 'idle')
                if (nextStatus === 'offline') {
                    setSubagents((prev) => prev.filter((a) => a.agentId !== aid))
                    return true
                }
                const matched = subagentsRef.current.some((a) => a.agentId === aid)
                if (!matched) {
                    void refreshSubagents()
                    return true
                }
                setSubagents((prev) =>
                    prev.map((a) =>
                        a.agentId === aid
                            ? {
                                  ...a,
                                  status: nextStatus,
                                  enabled:
                                      typeof ev.payload?.enabled === 'boolean'
                                          ? ev.payload.enabled
                                          : a.enabled,
                              }
                            : a
                    )
                )
                return true
            }

            return false
        },
        [refreshSubagents]
    )

    const toggleSubagent = useCallback(async (agentId: string, enabled: boolean) => {
        try {
            const next = await API.agentSetSubagentEnabled(agentId, enabled)
            setSubagents(next || [])
        } catch (err) {
            toast.error(typeof err === 'string' ? err : err instanceof Error ? err.message : String(err))
        }
    }, [])

    return {
        subagents,
        refreshSubagents,
        toggleSubagent,
        handleSubagentEvent,
    }
}
