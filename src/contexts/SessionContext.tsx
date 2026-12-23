import { protectDrafts } from '@/components/db/DataTab/drafts'
import React, { createContext, useContext, useState, useCallback, useEffect, useRef, useMemo, ReactNode } from 'react'
import {
    SessionInfo,
    RedisSessionInfo,
    MysqlSessionInfo,
    PostgresSessionInfo,
    MqttSessionInfo,
    MongoSessionInfo,
    SqliteSessionInfo,
    DockerSessionInfo,
    K8sSessionInfo,
    ConnType,
} from '@/types'
import {
    disconnectHelper,
    getAllOpenTabs,
    getDetachedSessionStorageKey,
    getDetachedWindowLabel,
    getTabKey,
    pickAdjacentFallback,
} from './sessionHelpers'
import { API, subscribe } from '@/api'
import i18n from '@/i18n'

export type ToolKind = 'api' | 'devtools' | 'agent' | 'wiki'
export type TabKind = ConnType | ToolKind

export interface ActiveTarget {
    kind: TabKind
    id?: string | null
}

export interface SessionsState {
    ssh: SessionInfo[]
    redis: RedisSessionInfo[]
    mysql: MysqlSessionInfo[]
    postgres: PostgresSessionInfo[]
    mqtt: MqttSessionInfo[]
    mongo: MongoSessionInfo[]
    sqlite: SqliteSessionInfo[]
    docker: DockerSessionInfo[]
    k8s: K8sSessionInfo[]
}

export interface ToolsState {
    api: { open: boolean; active: boolean }
    devtools: { open: boolean; active: boolean }
    agent: { open: boolean; active: boolean; awaitingApproval: boolean }
    wiki: { open: boolean; active: boolean }
}

export interface SessionContextValue {
    sessions: SessionsState
    tools: ToolsState
    activeTarget: ActiveTarget | null
    detachedKeys: Set<string>
    sidebarOpen: boolean
    toggleSidebar: () => void
    setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>
    activateTab: (kind: TabKind | null, id?: string | null) => void
    closeSession: (kind: ConnType, id: string) => Promise<void>
    addSession: <K extends keyof SessionsState>(kind: K, info: SessionsState[K][number]) => void
    updateSession: <K extends keyof SessionsState>(kind: K, id: string, updater: Partial<SessionsState[K][number]>) => void
    openTool: (tool: ToolKind) => void
    closeTool: (tool: ToolKind) => void
    detachTab: (kind: TabKind, id?: string | null, pos?: { screenX: number; screenY: number }) => Promise<void>
    isTabDetached: (kind: TabKind, id?: string | null) => boolean
    setAgentAwaitingApproval: (waiting: boolean) => void
    dispatchAgentPrompt: (prompt: string) => void
    consumePendingAgentPrompt: () => string | null
}

const initialSessionsState: SessionsState = {
    ssh: [],
    redis: [],
    mysql: [],
    postgres: [],
    mqtt: [],
    mongo: [],
    sqlite: [],
    docker: [],
    k8s: [],
}

const initialToolsState: ToolsState = {
    api: { open: false, active: false },
    devtools: { open: false, active: false },
    agent: { open: true, active: true, awaitingApproval: false },
    wiki: { open: false, active: false },
}

export const SessionContext = createContext<SessionContextValue | null>(null)

export function useSession() {
    const ctx = useContext(SessionContext)
    if (!ctx) {
        throw new Error('useSession must be used within a SessionProvider')
    }
    return ctx
}

export function SessionProvider({ children }: { children: ReactNode }) {
    const [sessions, setSessions] = useState<SessionsState>(initialSessionsState)
    const [tools, setTools] = useState<ToolsState>(initialToolsState)
    const [activeTarget, setActiveTarget] = useState<ActiveTarget | null>({ kind: 'agent', id: null })
    const [detachedKeys, setDetachedKeys] = useState<Set<string>>(() => new Set())
    const [sidebarOpen, setSidebarOpen] = useState<boolean>(true)

    const sessionsRef = useRef(sessions)
    const toolsRef = useRef(tools)
    const detachedKeysRef = useRef(detachedKeys)
    const closingSessionsRef = useRef<Set<string>>(new Set())
    const pendingAgentPromptRef = useRef<string | null>(null)
    useEffect(() => {
        sessionsRef.current = sessions
        toolsRef.current = tools
        detachedKeysRef.current = detachedKeys
    }, [sessions, tools, detachedKeys])

    const toggleSidebar = useCallback(() => {
        setSidebarOpen((prev) => !prev)
    }, [])

    const isTabDetached = useCallback((kind: TabKind, id: string | null = null) => {
        return detachedKeysRef.current.has(getTabKey(kind, id))
    }, [])

    const activateTab = useCallback((kind: TabKind | null, id: string | null = null) => {
        if (!kind) {
            setActiveTarget({ kind: 'agent', id: null })
            setTools((prev) => ({
                api: { ...prev.api, active: false },
                devtools: { ...prev.devtools, active: false },
                agent: { ...prev.agent, open: true, active: true },
                wiki: { ...prev.wiki, active: false },
            }))
            return
        }

        const key = getTabKey(kind, id)
        if (detachedKeysRef.current.has(key)) {
            void API.focusWindow(getDetachedWindowLabel(kind, id))
            return
        }

        if (kind === 'api' || kind === 'devtools' || kind === 'agent' || kind === 'wiki') {
            setActiveTarget((prev) => (prev?.kind === kind && !prev?.id ? prev : { kind, id: null }))
            setTools((prev) => {
                const nextApiOpen = kind === 'api' ? true : prev.api.open
                const nextApiActive = kind === 'api'
                const nextDevOpen = kind === 'devtools' ? true : prev.devtools.open
                const nextDevActive = kind === 'devtools'
                const nextAgentActive = kind === 'agent'
                const nextWikiOpen = kind === 'wiki' ? true : prev.wiki.open
                const nextWikiActive = kind === 'wiki'
                if (
                    prev.api.open === nextApiOpen &&
                    prev.api.active === nextApiActive &&
                    prev.devtools.open === nextDevOpen &&
                    prev.devtools.active === nextDevActive &&
                    prev.agent.open &&
                    prev.agent.active === nextAgentActive &&
                    prev.wiki.open === nextWikiOpen &&
                    prev.wiki.active === nextWikiActive
                ) {
                    return prev
                }
                return {
                    api: { open: nextApiOpen, active: nextApiActive },
                    devtools: { open: nextDevOpen, active: nextDevActive },
                    agent: { ...prev.agent, open: true, active: nextAgentActive },
                    wiki: { open: nextWikiOpen, active: nextWikiActive },
                }
            })
        } else {
            setActiveTarget((prev) => (prev?.kind === kind && prev?.id === id ? prev : { kind, id }))
            setTools((prev) => {
                if (!prev.api.active && !prev.devtools.active && prev.agent.open && !prev.agent.active && !prev.wiki.active) {
                    return prev
                }
                return {
                    api: { ...prev.api, active: false },
                    devtools: { ...prev.devtools, active: false },
                    agent: { ...prev.agent, open: true, active: false },
                    wiki: { ...prev.wiki, active: false },
                }
            })
        }
    }, [])

    const detachTab = useCallback(
        async (kind: TabKind, id: string | null = null, pos?: { screenX: number; screenY: number }) => {
            if (kind === 'agent') return
            const tabKey = getTabKey(kind, id)
            const winLabel = getDetachedWindowLabel(kind, id)

            if (detachedKeysRef.current.has(tabKey)) {
                await API.focusWindow(winLabel)
                return
            }

            if (!await protectDrafts(kind + ':' + id)) return
            let title = 'xTerminal'
            let sessionObj: any = null

            if (kind === 'api') {
                title = i18n.t('sidebar:tools.apiDebug', 'API 调试')
            } else if (kind === 'devtools') {
                title = i18n.t('sidebar:tools.devTools', '开发工具')
            } else if (kind === 'wiki') {
                title = i18n.t('sidebar:tools.wiki', '知识库')
            } else {
                const list = sessionsRef.current[kind] as Array<any>
                sessionObj = list?.find((s) => s.id === id) || null
                if (!sessionObj) return
                title = sessionObj.title || `${kind.toUpperCase()} (${id})`
            }

            try {
                localStorage.setItem(
                    getDetachedSessionStorageKey(kind, id),
                    JSON.stringify({
                        kind,
                        id: id ?? null,
                        title,
                        session: sessionObj,
                        ts: Date.now(),
                    })
                )
            } catch {
                // ignore storage quota errors
            }

            const targetToDetach: ActiveTarget = { kind, id: id ?? null }
            const allVisibleTabs = getAllOpenTabs(
                sessionsRef.current,
                toolsRef.current,
                detachedKeysRef.current
            )
            const fallback =
                pickAdjacentFallback(targetToDetach, allVisibleTabs) ?? { kind: 'agent', id: null }

            const nextDetached = new Set(detachedKeysRef.current)
            nextDetached.add(tabKey)
            detachedKeysRef.current = nextDetached
            setDetachedKeys(nextDetached)

            setActiveTarget((curr) => {
                if (curr?.kind === kind && (curr?.id ?? null) === (id ?? null)) {
                    return fallback
                }
                return curr
            })

            if (
                fallback.kind === 'api' ||
                fallback.kind === 'devtools' ||
                fallback.kind === 'agent' ||
                fallback.kind === 'wiki'
            ) {
                setTools((prev) => ({
                    ...prev,
                    api: { ...prev.api, active: fallback.kind === 'api' },
                    devtools: { ...prev.devtools, active: fallback.kind === 'devtools' },
                    agent: { ...prev.agent, active: fallback.kind === 'agent' },
                    wiki: { ...prev.wiki, active: fallback.kind === 'wiki' },
                }))
            }

            const urlQuery = `?detached=1&kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id || '')}`
            try {
                await API.openTabWindow({
                    windowLabel: winLabel,
                    title: `${title} - xTerminal`,
                    urlQuery,
                    x: pos ? Math.max(0, Math.round(pos.screenX - 220)) : undefined,
                    y: pos ? Math.max(0, Math.round(pos.screenY - 18)) : undefined,
                })
            } catch (e) {
                // If window creation failed, revert detached state
                const reverted = new Set(detachedKeysRef.current)
                reverted.delete(tabKey)
                detachedKeysRef.current = reverted
                setDetachedKeys(reverted)
                console.error('openTabWindow failed:', e)
            }
        },
        []
    )

    const openTool = useCallback((tool: ToolKind) => {
        activateTab(tool)
    }, [activateTab])

    const dispatchAgentPrompt = useCallback((prompt: string) => {
        const clean = prompt.trim()
        if (!clean) return
        pendingAgentPromptRef.current = clean
        activateTab('agent')
        window.dispatchEvent(new CustomEvent('agent:dispatch-prompt', { detail: { prompt: clean } }))
    }, [activateTab])

    const consumePendingAgentPrompt = useCallback(() => {
        const val = pendingAgentPromptRef.current
        pendingAgentPromptRef.current = null
        return val
    }, [])

    const setAgentAwaitingApproval = useCallback((waiting: boolean) => {
        setTools((prev) =>
            prev.agent.awaitingApproval === waiting
                ? prev
                : { ...prev, agent: { ...prev.agent, awaitingApproval: waiting } }
        )
    }, [])

    const closeTool = useCallback((tool: ToolKind) => {
        if (tool === 'agent') return
        const tabKey = getTabKey(tool, null)
        if (detachedKeysRef.current.has(tabKey)) {
            const next = new Set(detachedKeysRef.current)
            next.delete(tabKey)
            detachedKeysRef.current = next
            setDetachedKeys(next)
            try {
                localStorage.removeItem(getDetachedSessionStorageKey(tool, null))
            } catch {}
        }
        const closedTarget: ActiveTarget = { kind: tool, id: null }
        const allTabs = getAllOpenTabs(sessionsRef.current, toolsRef.current, detachedKeysRef.current)
        const fallback = pickAdjacentFallback(closedTarget, allTabs) ?? { kind: 'agent', id: null }

        setTools((prev) => ({
            ...prev,
            [tool]: { open: false, active: false },
            ...(fallback.kind === 'api' || fallback.kind === 'devtools' || fallback.kind === 'agent' || fallback.kind === 'wiki'
                ? { [fallback.kind]: { ...prev[fallback.kind], active: true } }
                : {}),
        }))

        setActiveTarget((curr) => {
            if (curr?.kind === tool) {
                return fallback
            }
            return curr
        })
    }, [])

    const addSession = useCallback(<K extends keyof SessionsState>(kind: K, info: SessionsState[K][number]) => {
        setSessions((prev) => {
            const list = prev[kind] as Array<{ id: string }>
            const filtered = list.filter((s) => s.id !== info.id)
            return {
                ...prev,
                [kind]: [...filtered, info],
            }
        })
        activateTab(kind as TabKind, info.id)
    }, [activateTab])

    const updateSession = useCallback(<K extends keyof SessionsState>(kind: K, id: string, updater: Partial<SessionsState[K][number]>) => {
        setSessions((prev) => {
            const list = prev[kind] as Array<{ id: string }>
            if (!list || !list.some((item) => item.id === id)) {
                return prev
            }
            return {
                ...prev,
                [kind]: list.map((item) => (item.id === id ? { ...item, ...updater } : item)),
            }
        })
    }, [])

    const closeSession = useCallback(async (kind: ConnType, id: string) => {
        const sessionKey = `${kind}:${id}`
        if (closingSessionsRef.current.has(sessionKey)) {
            return
        }

        const list = sessionsRef.current[kind] as Array<{ id: string }> | undefined
        if (!list || !list.some((s) => s.id === id)) {
            return
        }

        closingSessionsRef.current.add(sessionKey)
        try {
            if (!await protectDrafts(sessionKey)) return
            await disconnectHelper(kind, id)
        } finally {
            closingSessionsRef.current.delete(sessionKey)
        }

        const tabKey = getTabKey(kind, id)
        if (detachedKeysRef.current.has(tabKey)) {
            const next = new Set(detachedKeysRef.current)
            next.delete(tabKey)
            detachedKeysRef.current = next
            setDetachedKeys(next)
            try {
                localStorage.removeItem(getDetachedSessionStorageKey(kind, id))
            } catch {}
        }

        const closedTarget: ActiveTarget = { kind, id }
        const allTabs = getAllOpenTabs(sessionsRef.current, toolsRef.current, detachedKeysRef.current)
        const fallback = pickAdjacentFallback(closedTarget, allTabs) ?? { kind: 'agent', id: null }

        setSessions((prev) => {
            const currentList = prev[kind] as Array<{ id: string }>
            if (!currentList.some((s) => s.id === id)) {
                return prev
            }
            const nextList = currentList.filter((s) => s.id !== id)
            return {
                ...prev,
                [kind]: nextList,
            }
        })

        setActiveTarget((curr) => {
            if (curr?.kind === kind && curr?.id === id) {
                return fallback
            }
            return curr
        })

        if (fallback.kind === 'api' || fallback.kind === 'devtools' || fallback.kind === 'agent' || fallback.kind === 'wiki') {
            setTools((prev) => ({
                ...prev,
                api: { ...prev.api, active: fallback.kind === 'api' },
                devtools: { ...prev.devtools, active: fallback.kind === 'devtools' },
                agent: { ...prev.agent, active: fallback.kind === 'agent' },
                wiki: { ...prev.wiki, active: fallback.kind === 'wiki' },
            }))
        }
    }, [])

    useEffect(() => {
        const isDetachedWindow =
            typeof window !== 'undefined' &&
            new URLSearchParams(window.location.search).get('detached') === '1'
        if (isDetachedWindow) return

        const offRestore = subscribe(
            'tab:restore',
            (ev: { kind?: TabKind; id?: string | null; session?: any }) => {
                if (!ev?.kind) return
                const kind = ev.kind
                const id = ev.id ?? null
                const tabKey = getTabKey(kind, id)

                if (detachedKeysRef.current.has(tabKey)) {
                    const next = new Set(detachedKeysRef.current)
                    next.delete(tabKey)
                    detachedKeysRef.current = next
                    setDetachedKeys(next)
                }
                try {
                    localStorage.removeItem(getDetachedSessionStorageKey(kind, id))
                } catch {}

                if (
                    kind !== 'api' &&
                    kind !== 'devtools' &&
                    kind !== 'agent' &&
                    kind !== 'wiki' &&
                    id &&
                    ev.session
                ) {
                    updateSession(kind, id, ev.session)
                }

                activateTab(kind, id)
                void API.focusWindow('main')
            }
        )

        const offCloseDisconnect = subscribe(
            'tab:close-disconnect',
            (ev: { kind?: TabKind; id?: string | null }) => {
                if (!ev?.kind) return
                const kind = ev.kind
                const id = ev.id ?? null
                if (kind === 'api' || kind === 'devtools' || kind === 'wiki') {
                    closeTool(kind)
                } else if (kind !== 'agent' && id) {
                    void closeSession(kind, id)
                }
            }
        )

        return () => {
            offRestore()
            offCloseDisconnect()
        }
    }, [activateTab, updateSession, closeTool, closeSession])

    const contextValue = useMemo<SessionContextValue>(
        () => ({
            sessions,
            tools,
            activeTarget,
            detachedKeys,
            sidebarOpen,
            toggleSidebar,
            setSidebarOpen,
            activateTab,
            closeSession,
            addSession,
            updateSession,
            openTool,
            closeTool,
            detachTab,
            isTabDetached,
            setAgentAwaitingApproval,
            dispatchAgentPrompt,
            consumePendingAgentPrompt,
        }),
        [
            sessions,
            tools,
            activeTarget,
            detachedKeys,
            sidebarOpen,
            toggleSidebar,
            activateTab,
            closeSession,
            addSession,
            updateSession,
            openTool,
            closeTool,
            detachTab,
            isTabDetached,
            setAgentAwaitingApproval,
            dispatchAgentPrompt,
            consumePendingAgentPrompt,
        ]
    )

    return (
        <SessionContext.Provider value={contextValue}>
            {children}
        </SessionContext.Provider>
    )
}
