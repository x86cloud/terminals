import { memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { Plus, Link as LinkIcon, BarChart2, Bot, BookOpen } from 'lucide-react'
import AppLogo from '@/components/AppLogo'
import SessionPaneRenderer from '@/components/app/SessionPaneRenderer'
import a from '@/components/app/Stage.module.less'
import { AppSettings } from '@/types'
import { useSession } from '@/contexts/SessionContext'

const SESSION_KINDS = [
    'docker',
    'k8s',
    'redis',
    'mysql',
    'postgres',
    'mqtt',
    'mongo',
    'sqlite',
] as const

type SessionPaneKind = 'ssh' | (typeof SESSION_KINDS)[number]

const StageSessionPane = memo(function StageSessionPane({
    kind,
    session,
    active,
    nativeDrop,
    settings,
    onPathChange,
    onCloseSession,
    onRedisDbChange,
    onDbSelect,
}: {
    kind: SessionPaneKind
    session: any
    active: boolean
    nativeDrop?: boolean
    settings?: AppSettings
    onPathChange?: (sessionId: string, p: string) => void
    onCloseSession: (kind: SessionPaneKind, id: string) => void
    onRedisDbChange?: (id: string, db: number, dbSize: number) => void
    onDbSelect?: (dbKind: 'mysql' | 'postgres' | 'mongo', id: string, database: string) => void
}) {
    const handleClose = useCallback(() => {
        onCloseSession(kind, session.id)
    }, [kind, onCloseSession, session.id])

    return (
        <div className={active ? `${a.paneLayer} ${a.paneLayerActive}` : a.paneLayer} aria-hidden={!active}>
            <SessionPaneRenderer
                kind={kind}
                session={session}
                active={active}
                nativeDrop={nativeDrop}
                settings={settings}
                onPathChange={onPathChange}
                onClose={handleClose}
                onRedisDbChange={onRedisDbChange}
                onDbSelect={onDbSelect}
            />
        </div>
    )
})

export interface StageProps {
    nativeDrop: boolean
    settings: AppSettings
    onUpdateSettings?: (newSettings: AppSettings) => Promise<void>
    onPathChange: (sessionId: string, p: string) => void
    onNewServer: () => void
    onOpenSettings?: () => void
}

export default function Stage({
    nativeDrop,
    settings,
    onUpdateSettings,
    onPathChange,
    onNewServer,
    onOpenSettings,
}: StageProps) {
    const { t } = useTranslation(['common', 'sidebar'])
    const {
        sessions,
        tools,
        activeTarget,
        detachedKeys,
        closeSession,
        closeTool,
        updateSession,
        openTool,
        setAgentAwaitingApproval,
    } = useSession()

    const activeSshId = activeTarget?.kind === 'ssh' ? activeTarget.id : null

    const handleCloseSession = useCallback(
        (kind: SessionPaneKind, id: string) => {
            void closeSession(kind, id)
        },
        [closeSession],
    )
    const handleCloseDevtools = useCallback(() => closeTool('devtools'), [closeTool])
    const handleCloseApi = useCallback(() => closeTool('api'), [closeTool])
    const handleCloseAgent = useCallback(() => closeTool('agent'), [closeTool])
    const handleCloseWiki = useCallback(() => closeTool('wiki'), [closeTool])

    const handleRedisDbChange = useCallback(
        (id: string, db: number, dbSize: number) => updateSession('redis', id, { db, dbSize }),
        [updateSession],
    )
    const handleDbSelect = useCallback(
        (dbKind: 'mysql' | 'postgres' | 'mongo', id: string, database: string) =>
            updateSession(dbKind, id, { database }),
        [updateSession],
    )

    return (
        <div className={a.stage}>
            {!activeTarget && (
                <div className={a.welcomePane}>
                    <div className={a.welcomeCard}>
                        <div className={a.welcomeLogo}>
                            <AppLogo size={48} />
                        </div>
                        <h1 className={a.welcomeTitle}>xTerminal</h1>
                        <p className={a.welcomeSubtitle}>
                            {t('common:welcomeSubtitle', '从左侧选择一台服务器发起连接，或创建一个新会话')}
                        </p>
                        <div className={a.welcomeActions}>
                            <Button
                                variant="primary"
                                icon={<Plus size={15} />}
                                onClick={() => onNewServer()}
                            >
                                {t('sidebar:newConnection', '新建连接')}
                            </Button>
                            <Button
                                icon={<Bot size={15} />}
                                onClick={() => openTool('agent')}
                            >
                                {t('sidebar:tools.agent', 'AI 智能体')}
                            </Button>
                            <Button
                                icon={<LinkIcon size={15} />}
                                onClick={() => openTool('api')}
                            >
                                {t('sidebar:tools.apiDebug', 'API 调试')}
                            </Button>
                            <Button
                                icon={<BookOpen size={15} />}
                                onClick={() => openTool('wiki')}
                            >
                                {t('sidebar:tools.wiki', '知识库')}
                            </Button>
                            <Button
                                icon={<BarChart2 size={15} />}
                                onClick={() => openTool('devtools')}
                            >
                                {t('sidebar:tools.devTools', '开发工具')}
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {sessions.ssh
                .filter((s) => !detachedKeys.has(`ssh:${s.id}`))
                .map((s) => (
                    <StageSessionPane
                        key={s.id}
                        kind="ssh"
                        session={s}
                        active={s.id === activeSshId}
                        nativeDrop={nativeDrop}
                        settings={settings}
                        onPathChange={onPathChange}
                        onCloseSession={handleCloseSession}
                    />
                ))}

            {SESSION_KINDS.map((kind) =>
                sessions[kind]
                    .filter((s) => !detachedKeys.has(`${kind}:${s.id}`))
                    .map((s) => (
                        <StageSessionPane
                            key={s.id}
                            kind={kind}
                            session={s}
                            active={activeTarget?.kind === kind && activeTarget.id === s.id}
                            onCloseSession={handleCloseSession}
                            onRedisDbChange={handleRedisDbChange}
                            onDbSelect={handleDbSelect}
                        />
                    ))
            )}

            {tools.devtools.open && !detachedKeys.has('devtools') && (
                <div
                    className={activeTarget?.kind === 'devtools' ? `${a.paneLayer} ${a.paneLayerActive}` : a.paneLayer}
                    aria-hidden={activeTarget?.kind !== 'devtools'}
                >
                    <SessionPaneRenderer
                        kind="devtools"
                        active={activeTarget?.kind === 'devtools'}
                        onClose={handleCloseDevtools}
                    />
                </div>
            )}

            {tools.api.open && !detachedKeys.has('api') && (
                <div
                    className={activeTarget?.kind === 'api' ? `${a.paneLayer} ${a.paneLayerActive}` : a.paneLayer}
                    aria-hidden={activeTarget?.kind !== 'api'}
                >
                    <SessionPaneRenderer
                        kind="api"
                        active={activeTarget?.kind === 'api'}
                        onClose={handleCloseApi}
                    />
                </div>
            )}

            {tools.agent.open && (
                <div
                    className={activeTarget?.kind === 'agent' ? `${a.paneLayer} ${a.paneLayerActive}` : a.paneLayer}
                    aria-hidden={activeTarget?.kind !== 'agent'}
                >
                    <SessionPaneRenderer
                        kind="agent"
                        active={activeTarget?.kind === 'agent'}
                        settings={settings}
                        onOpenSettings={onOpenSettings}
                        onAwaitingApprovalChange={setAgentAwaitingApproval}
                        onClose={handleCloseAgent}
                    />
                </div>
            )}

            {tools.wiki.open && !detachedKeys.has('wiki') && (
                <div
                    className={activeTarget?.kind === 'wiki' ? `${a.paneLayer} ${a.paneLayerActive}` : a.paneLayer}
                    aria-hidden={activeTarget?.kind !== 'wiki'}
                >
                    <SessionPaneRenderer
                        kind="wiki"
                        active={activeTarget?.kind === 'wiki'}
                        settings={settings}
                        onUpdateSettings={onUpdateSettings}
                        onClose={handleCloseWiki}
                    />
                </div>
            )}
        </div>
    )
}
