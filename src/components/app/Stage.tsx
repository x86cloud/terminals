import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui'
import { Plus, Link as LinkIcon, BarChart2, Bot, BookOpen } from 'lucide-react'
import AppLogo from '@/components/AppLogo'
import SessionPaneRenderer from '@/components/app/SessionPaneRenderer'
import a from '@/components/app/Stage.module.less'
import { AppSettings } from '@/types'
import { useSession } from '@/contexts/SessionContext'

const hiddenPane = { display: 'none' as const }
const shownPane = {
    display: 'flex' as const,
    flexDirection: 'column' as const,
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    width: '100%',
    height: '100%',
}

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
                    <SessionPaneRenderer
                        key={s.id}
                        kind="ssh"
                        session={s}
                        active={s.id === activeSshId}
                        nativeDrop={nativeDrop}
                        settings={settings}
                        onPathChange={onPathChange}
                        onClose={() => void closeSession('ssh', s.id)}
                    />
                ))}

            {SESSION_KINDS.map((kind) =>
                sessions[kind]
                    .filter((s) => !detachedKeys.has(`${kind}:${s.id}`))
                    .map((s) => {
                        const isActive = activeTarget?.kind === kind && activeTarget.id === s.id
                        return (
                            <div key={s.id} style={isActive ? shownPane : hiddenPane}>
                                <SessionPaneRenderer
                                    kind={kind}
                                    session={s}
                                    active={isActive}
                                    onClose={() => void closeSession(kind, s.id)}
                                    onRedisDbChange={handleRedisDbChange}
                                    onDbSelect={handleDbSelect}
                                />
                            </div>
                        )
                    })
            )}

            {tools.devtools.open && !detachedKeys.has('devtools') && (
                <div style={activeTarget?.kind === 'devtools' ? shownPane : hiddenPane}>
                    <SessionPaneRenderer
                        kind="devtools"
                        active={activeTarget?.kind === 'devtools'}
                        onClose={() => closeTool('devtools')}
                    />
                </div>
            )}

            {tools.api.open && !detachedKeys.has('api') && (
                <div style={activeTarget?.kind === 'api' ? shownPane : hiddenPane}>
                    <SessionPaneRenderer
                        kind="api"
                        active={activeTarget?.kind === 'api'}
                        onClose={() => closeTool('api')}
                    />
                </div>
            )}

            {tools.agent.open && (
                <div style={activeTarget?.kind === 'agent' ? shownPane : hiddenPane}>
                    <SessionPaneRenderer
                        kind="agent"
                        active={activeTarget?.kind === 'agent'}
                        settings={settings}
                        onOpenSettings={onOpenSettings}
                        onAwaitingApprovalChange={setAgentAwaitingApproval}
                        onClose={() => closeTool('agent')}
                    />
                </div>
            )}

            {tools.wiki.open && !detachedKeys.has('wiki') && (
                <div style={activeTarget?.kind === 'wiki' ? shownPane : hiddenPane}>
                    <SessionPaneRenderer
                        kind="wiki"
                        active={activeTarget?.kind === 'wiki'}
                        settings={settings}
                        onUpdateSettings={onUpdateSettings}
                        onClose={() => closeTool('wiki')}
                    />
                </div>
            )}
        </div>
    )
}
