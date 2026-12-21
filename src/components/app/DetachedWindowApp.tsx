import { protectDrafts } from '@/components/db/DataTab/drafts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { BarChart2, BookOpen, Link as LinkIcon } from 'lucide-react'
import ClientIcon from '@/components/ClientIcon'
import TitleBar from '@/components/TitleBar'
import { ConfirmModal, ConfirmState } from '@/components/Modal'
import SessionPaneRenderer from '@/components/app/SessionPaneRenderer'
import { useSession, TabKind } from '@/contexts/SessionContext'
import {
    getDetachedSessionStorageKey,
    getDetachedWindowLabel,
} from '@/contexts/sessionHelpers'
import { API, subscribe } from '@/api'
import { AppSettings, ConnDisconnectedEvent, ConnReconnectedEvent, ConnType, SshDisconnectedEvent } from '@/types'
import { useSshNativeDrop } from '@/utils/useSshNativeDrop'
import a from '@/components/App.module.less'
import st from '@/components/app/Stage.module.less'

const emptyConfirm: ConfirmState = { open: false, title: '', message: '' }

interface DetachedWindowAppProps {
    settings: AppSettings
    onUpdateSettings: (newSettings: AppSettings) => Promise<void>
    onToggleTheme: () => void
}

export default function DetachedWindowApp({
    settings,
    onUpdateSettings,
    onToggleTheme,
}: DetachedWindowAppProps) {
    const { t } = useTranslation(['common', 'sidebar'])
    const { sessions, addSession, updateSession, openTool } = useSession()

    const queryParams = useMemo(() => {
        const sp = new URLSearchParams(window.location.search)
        const kind = (sp.get('kind') || 'ssh') as TabKind
        const id = sp.get('id') || null
        return { kind, id }
    }, [])

    const { kind, id } = queryParams
    const winLabel = useMemo(() => getDetachedWindowLabel(kind, id), [kind, id])

    const [initialMeta] = useState<{ title: string; session: any }>(() => {
        try {
            const raw = localStorage.getItem(getDetachedSessionStorageKey(kind, id))
            if (raw) {
                const parsed = JSON.parse(raw)
                return {
                    title: parsed?.title || 'xTerminal',
                    session: parsed?.session || null,
                }
            }
        } catch {
            // ignore
        }
        return { title: 'xTerminal', session: null }
    })

    const [confirm, setConfirm] = useState<ConfirmState>(emptyConfirm)
    const pathsRef = useRef<Record<string, string>>({})
    const closingRef = useRef(false)

    // Mount session or tool into local SessionContext so child components work identically
    useEffect(() => {
        if (kind === 'api' || kind === 'devtools' || kind === 'wiki') {
            openTool(kind)
        } else if (kind !== 'agent' && initialMeta.session) {
            addSession(kind, initialMeta.session)
            if (kind === 'ssh' && initialMeta.session.homeDir) {
                pathsRef.current[initialMeta.session.id] = initialMeta.session.homeDir
            }
        }
    }, [kind, initialMeta, addSession, openTool])

    const currentSession = useMemo(() => {
        if (kind === 'api' || kind === 'devtools' || kind === 'agent' || kind === 'wiki') {
            return null
        }
        const list = sessions[kind] as Array<any>
        return list?.find((s) => s.id === id) || initialMeta.session
    }, [kind, id, sessions, initialMeta.session])

    const currentSessionRef = useRef(currentSession)
    currentSessionRef.current = currentSession

    const settingsRef = useRef(settings)
    settingsRef.current = settings

    const handleRestoreToMain = useCallback(async () => {
        if (closingRef.current || !await protectDrafts(kind + ':' + id)) return
        closingRef.current = true
        await API.emitGlobalEvent('tab:restore', {
            kind,
            id,
            session: currentSessionRef.current,
        })
        await API.closeTabWindow(winLabel)
    }, [kind, id, winLabel])

    const handleCloseAndDisconnect = useCallback(async () => {
        if (closingRef.current || !await protectDrafts(kind + ':' + id)) return
        closingRef.current = true
        await API.emitGlobalEvent('tab:close-disconnect', {
            kind,
            id,
        })
        await API.closeTabWindow(winLabel)
    }, [kind, id, winLabel])

    const handleWindowCloseRequest = useCallback(() => {
        const action = settingsRef.current.tabWindowCloseAction || 'restore'
        if (action === 'close') {
            void handleCloseAndDisconnect()
        } else {
            void handleRestoreToMain()
        }
    }, [handleCloseAndDisconnect, handleRestoreToMain])

    useEffect(() => {
        const offReqClose = subscribe('tab-window:request-close', () => {
            handleWindowCloseRequest()
        })
        return () => {
            offReqClose()
        }
    }, [handleWindowCloseRequest])

    // SSH disconnect & normal exit handling inside detached window
    useEffect(() => {
        if (kind !== 'ssh' || !id) return
        const offClosed = subscribe('session:closed', (sessionId: string) => {
            if (sessionId === id) {
                void handleCloseAndDisconnect()
            }
        })
        const offSshDisconnected = subscribe('ssh:disconnected', (ev: SshDisconnectedEvent) => {
            if (!ev?.sessionId || ev.sessionId !== id) return
            if (ev.normalExit) {
                void handleCloseAndDisconnect()
                return
            }
            updateSession('ssh', id, {
                connected: false,
                reconnectState: 'reconnecting',
            })
        })
        return () => {
            offClosed()
            offSshDisconnected()
        }
    }, [kind, id, updateSession, handleCloseAndDisconnect])

    // Generic connection state handling for non-SSH protocols inside detached window
    useEffect(() => {
        if (!id || kind === 'ssh') return
        const offConnDisconnected = subscribe('conn:disconnected', (ev: ConnDisconnectedEvent) => {
            if (!ev?.kind || !ev?.id || ev.kind !== kind || ev.id !== id) return
            updateSession(ev.kind as any, id, {
                connected: false,
                reconnectState: 'reconnecting',
            })
        })
        const offConnReconnected = subscribe('conn:reconnected', (ev: ConnReconnectedEvent) => {
            if (!ev?.kind || !ev?.id || ev.kind !== kind || ev.id !== id) return
            updateSession(ev.kind as any, id, {
                connected: true,
                reconnectState: 'connected',
            })
        })
        return () => {
            offConnDisconnected()
            offConnReconnected()
        }
    }, [kind, id, updateSession])

    // Native file drop for detached SSH window
    const nativeDrop = useSshNativeDrop({
        enabled: kind === 'ssh' && Boolean(id),
        resolveTarget: (details) => {
            const attrs = details?.attributes || {}
            const attrPath = attrs['data-path']
            return {
                sessionId: id,
                remoteDir: attrPath || (id ? pathsRef.current[id] : '') || '/',
            }
        },
        setConfirm,
        emptyConfirm,
        t,
        onError: (msg) => toast.error(msg),
    })

    const handlePathChange = useCallback((sessionId: string, p: string) => {
        pathsRef.current[sessionId] = p
    }, [])

    const displayTitle = useMemo(() => {
        if (kind === 'devtools') return t('sidebar:tools.devTools', '开发工具')
        if (kind === 'api') return t('sidebar:tools.apiDebug', 'API 调试')
        if (kind === 'wiki') return t('sidebar:tools.wiki', '知识库')
        if (!currentSession) return initialMeta.title
        if (kind === 'redis') {
            return `${currentSession.title} · DB${currentSession.db ?? 0}`
        }
        if (
            (kind === 'mysql' || kind === 'postgres' || kind === 'mongo') &&
            currentSession.database
        ) {
            return `${currentSession.title} · ${currentSession.database}`
        }
        return currentSession.title || initialMeta.title
    }, [kind, currentSession, initialMeta.title, t])

    const titleIcon = useMemo(() => {
        if (kind === 'devtools') return <BarChart2 size={14} />
        if (kind === 'api') return <LinkIcon size={14} />
        if (kind === 'wiki') return <BookOpen size={14} />
        return <ClientIcon kind={kind as ConnType} size={15} />
    }, [kind])

    return (
        <div className={a.app}>
            <TitleBar
                isDetachedWindow
                activeTitle={displayTitle}
                titleIcon={titleIcon}
                onRestoreToMain={() => void handleRestoreToMain()}
                onRequestClose={handleWindowCloseRequest}
                themeMode={settings.themeMode}
                onToggleTheme={onToggleTheme}
                language={settings.language}
                onChangeLanguage={(lang) => void onUpdateSettings({ ...settings, language: lang })}
            />

            <div className={a.body}>
                <main className={a.main}>
                    <div className={`${a.mainCard} ${a.standalone}`}>
                        <div className={st.stage}>
                            <SessionPaneRenderer
                                kind={kind}
                                session={currentSession}
                                active={true}
                                nativeDrop={nativeDrop}
                                settings={settings}
                                onUpdateSettings={onUpdateSettings}
                                onPathChange={handlePathChange}
                                onClose={() => void handleCloseAndDisconnect()}
                                onRedisDbChange={(sid, db, dbSize) =>
                                    updateSession('redis', sid, { db, dbSize })
                                }
                                onDbSelect={(dbKind, sid, database) =>
                                    updateSession(dbKind, sid, { database })
                                }
                            />
                        </div>
                    </div>
                </main>
            </div>

            <ConfirmModal state={confirm} onCancel={() => setConfirm(emptyConfirm)} />
        </div>
    )
}
