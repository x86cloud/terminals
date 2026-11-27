import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App as AntdApp } from 'antd'
import { useTranslation } from 'react-i18next'
import { BarChart2, BookOpen, Link as LinkIcon } from 'lucide-react'
import ClientIcon from '@/components/ClientIcon'
import TitleBar from '@/components/TitleBar'
import ErrorBoundary from '@/components/ErrorBoundary'
import ConnectionGuard from '@/components/common/ConnectionGuard'
import { ConfirmModal, ConfirmState } from '@/components/Modal'
import SessionWorkspace from '@/pages/ssh/SessionWorkspace'
import RedisClient from '@/pages/redis/RedisClient'
import MysqlClient from '@/pages/mysql/MysqlClient'
import PostgresClient from '@/pages/postgres/PostgresClient'
import MqttClient from '@/pages/mqtt/MqttClient'
import MongoClient from '@/pages/mongo/MongoClient'
import SqliteClient from '@/pages/sqlite/SqliteClient'
import DockerClient from '@/pages/docker/DockerClient'
import K8sClient from '@/pages/k8s/K8sClient'
import ApiClient from '@/pages/api/ApiClient'
import DevTools from '@/components/DevTools'
import WikiPage from '@/pages/wiki/WikiPage'
import { useSession, TabKind } from '@/contexts/SessionContext'
import {
    getDetachedSessionStorageKey,
    getDetachedWindowLabel,
} from '@/contexts/sessionHelpers'
import { API, registerNativeFileDrop, subscribe, unregisterNativeFileDrop } from '@/api'
import { AppSettings, ConnDisconnectedEvent, ConnReconnectedEvent, ConnType, SshDisconnectedEvent } from '@/types'
import { errorMessage, formatSize } from '@/utils'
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
    const { message } = AntdApp.useApp()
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

    const [nativeDrop, setNativeDrop] = useState(false)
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
        if (closingRef.current) return
        closingRef.current = true
        await API.emitGlobalEvent('tab:restore', {
            kind,
            id,
            session: currentSessionRef.current,
        })
        await API.closeTabWindow(winLabel)
    }, [kind, id, winLabel])

    const handleCloseAndDisconnect = useCallback(async () => {
        if (closingRef.current) return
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
            offClosed()
            offSshDisconnected()
            offConnDisconnected()
            offConnReconnected()
        }
    }, [kind, id, updateSession, handleCloseAndDisconnect])

    // Native file drop for detached SSH window
    useEffect(() => {
        if (kind !== 'ssh' || !id) return
        const ok = registerNativeFileDrop((paths, details) => {
            const attrs = details?.attributes || {}
            const attrPath = attrs['data-path']
            const remoteDir = attrPath || pathsRef.current[id] || '/'
            const doUpload = () => {
                API.uploadPaths(id, remoteDir, paths).catch((err) =>
                    message.error(errorMessage(err))
                )
            }
            API.estimateUpload(id, remoteDir, paths)
                .then((est) => {
                    if (est.isInsufficient) {
                        setConfirm({
                            open: true,
                            title: t('common:insufficientStorageTitle', '远端存储空间不足'),
                            danger: true,
                            message: t(
                                'common:insufficientStorageMsg',
                                '上传大小 ({{totalSize}}) 超过远端剩余可用空间 ({{remoteFree}})，是否继续上传？',
                                {
                                    totalSize: formatSize(est.totalSize),
                                    remoteFree: formatSize(est.remoteFree),
                                }
                            ),
                            confirmText: t('common:confirmUpload', '确认上传'),
                            cancelText: t('common:cancel', '取消'),
                            onConfirm: () => {
                                setConfirm(emptyConfirm)
                                doUpload()
                            },
                        })
                        return
                    }
                    doUpload()
                })
                .catch(() => {
                    doUpload()
                })
        })
        setNativeDrop(ok)
        return () => {
            unregisterNativeFileDrop()
        }
    }, [kind, id, message, t])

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
                            {kind === 'ssh' && currentSession && (
                                <SessionWorkspace
                                    session={currentSession}
                                    active={true}
                                    nativeDrop={nativeDrop}
                                    onPathChange={handlePathChange}
                                />
                            )}

                            {kind === 'docker' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.docker', 'Docker 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ConnectionGuard
                                        kind="docker"
                                        id={currentSession.id}
                                        target={currentSession.target}
                                        enabled={currentSession.endpointType === 'ssh'}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    >
                                        <DockerClient
                                            session={currentSession}
                                            onClose={() => void handleCloseAndDisconnect()}
                                        />
                                    </ConnectionGuard>
                                </ErrorBoundary>
                            )}

                            {kind === 'k8s' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.k8s', 'Kubernetes 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <K8sClient session={currentSession} />
                                </ErrorBoundary>
                            )}

                            {kind === 'redis' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.redis', 'Redis 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ConnectionGuard
                                        kind="redis"
                                        id={currentSession.id}
                                        target={`${currentSession.host}:${currentSession.port}`}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    >
                                        <RedisClient
                                            session={currentSession}
                                            onClose={() => void handleCloseAndDisconnect()}
                                            onDbChange={(sid, db, dbSize) =>
                                                updateSession('redis', sid, { db, dbSize })
                                            }
                                        />
                                    </ConnectionGuard>
                                </ErrorBoundary>
                            )}

                            {kind === 'mysql' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.mysql', 'MySQL 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ConnectionGuard
                                        kind="mysql"
                                        id={currentSession.id}
                                        target={`${currentSession.host}:${currentSession.port}`}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    >
                                        <MysqlClient
                                            session={currentSession}
                                            onClose={() => void handleCloseAndDisconnect()}
                                            onChange={(sid, database) =>
                                                updateSession('mysql', sid, { database })
                                            }
                                        />
                                    </ConnectionGuard>
                                </ErrorBoundary>
                            )}

                            {kind === 'postgres' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.postgres', 'PostgreSQL 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ConnectionGuard
                                        kind="postgres"
                                        id={currentSession.id}
                                        target={`${currentSession.host}:${currentSession.port}`}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    >
                                        <PostgresClient
                                            session={currentSession}
                                            onClose={() => void handleCloseAndDisconnect()}
                                            onChange={(sid, database) =>
                                                updateSession('postgres', sid, { database })
                                            }
                                        />
                                    </ConnectionGuard>
                                </ErrorBoundary>
                            )}

                            {kind === 'mqtt' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.mqtt', 'MQTT 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ConnectionGuard
                                        kind="mqtt"
                                        id={currentSession.id}
                                        target={`${currentSession.host}:${currentSession.port}`}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    >
                                        <MqttClient
                                            session={currentSession}
                                            onClose={() => void handleCloseAndDisconnect()}
                                        />
                                    </ConnectionGuard>
                                </ErrorBoundary>
                            )}

                            {kind === 'mongo' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.mongo', 'MongoDB 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ConnectionGuard
                                        kind="mongo"
                                        id={currentSession.id}
                                        target={`${currentSession.host}:${currentSession.port}`}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    >
                                        <MongoClient
                                            session={currentSession}
                                            onClose={() => void handleCloseAndDisconnect()}
                                            onChange={(sid, database) =>
                                                updateSession('mongo', sid, { database })
                                            }
                                        />
                                    </ConnectionGuard>
                                </ErrorBoundary>
                            )}

                            {kind === 'sqlite' && currentSession && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.sqlite', 'SQLite 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <SqliteClient
                                        session={currentSession}
                                        onClose={() => void handleCloseAndDisconnect()}
                                    />
                                </ErrorBoundary>
                            )}

                            {kind === 'devtools' && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.devtools', 'DevTools 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <DevTools onClose={() => void handleCloseAndDisconnect()} />
                                </ErrorBoundary>
                            )}

                            {kind === 'api' && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.api', 'API 页面渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <ApiClient onClose={() => void handleCloseAndDisconnect()} />
                                </ErrorBoundary>
                            )}

                            {kind === 'wiki' && (
                                <ErrorBoundary
                                    title={t('common:errorBoundary.wiki', 'Wiki 知识库渲染异常')}
                                    onClose={() => void handleCloseAndDisconnect()}
                                >
                                    <WikiPage
                                        settings={settings}
                                        onUpdateSettings={onUpdateSettings}
                                    />
                                </ErrorBoundary>
                            )}
                        </div>
                    </div>
                </main>
            </div>

            <ConfirmModal state={confirm} onCancel={() => setConfirm(emptyConfirm)} />
        </div>
    )
}
