import { lazy, memo, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import ErrorBoundary from '@/components/ErrorBoundary'
import ConnectionGuard from '@/components/common/ConnectionGuard'
import { Spin } from '@/components/ui'
import type { TabKind } from '@/contexts/SessionContext'
import type { AppSettings } from '@/types'

const SessionWorkspace = lazy(() => import('@/pages/ssh/SessionWorkspace'))
const RedisClient = lazy(() => import('@/pages/redis/RedisClient'))
const MysqlClient = lazy(() => import('@/pages/mysql/MysqlClient'))
const PostgresClient = lazy(() => import('@/pages/postgres/PostgresClient'))
const MqttClient = lazy(() => import('@/pages/mqtt/MqttClient'))
const MongoClient = lazy(() => import('@/pages/mongo/MongoClient'))
const SqliteClient = lazy(() => import('@/pages/sqlite/SqliteClient'))
const DockerClient = lazy(() => import('@/pages/docker/DockerClient'))
const K8sClient = lazy(() => import('@/pages/k8s/K8sClient'))
const ApiClient = lazy(() => import('@/pages/api/ApiClient'))
const DevTools = lazy(() => import('@/components/DevTools'))
const AgentPage = lazy(() => import('@/pages/agent/AgentPage'))
const WikiPage = lazy(() => import('@/pages/wiki/WikiPage'))

const paneFallback = (
    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spin />
    </div>
)

export interface SessionPaneRendererProps {
    kind: TabKind
    session?: any
    active: boolean
    nativeDrop?: boolean
    settings?: AppSettings
    onUpdateSettings?: (newSettings: AppSettings) => Promise<void>
    onPathChange?: (sessionId: string, p: string) => void
    onOpenSettings?: () => void
    onAwaitingApprovalChange?: (awaiting: boolean) => void
    onClose: () => void
    onRedisDbChange?: (id: string, db: number, dbSize: number) => void
    onDbSelect?: (kind: 'mysql' | 'postgres' | 'mongo', id: string, database: string) => void
}

function SessionPaneRenderer({
    kind,
    session,
    active,
    nativeDrop = false,
    settings,
    onUpdateSettings,
    onPathChange,
    onOpenSettings,
    onAwaitingApprovalChange,
    onClose,
    onRedisDbChange,
    onDbSelect,
}: SessionPaneRendererProps) {
    const { t } = useTranslation(['common'])

    const renderPane = () => {
        switch (kind) {
        case 'ssh':
            if (!session) return null
            return (
                <SessionWorkspace
                    session={session}
                    active={active}
                    nativeDrop={nativeDrop}
                    terminalTheme={settings?.terminalTheme}
                    fontFamily={settings?.fontFamily}
                    fontSize={settings?.fontSize ? Number(settings.fontSize) : undefined}
                    onPathChange={onPathChange || (() => {})}
                />
            )
        case 'docker':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.docker', 'Docker 页面渲染异常')} onClose={onClose}>
                    <ConnectionGuard
                        kind="docker"
                        id={session.id}
                        target={session.target}
                        enabled={session.endpointType === 'ssh'}
                        onClose={onClose}
                    >
                        <DockerClient session={session} active={active} onClose={onClose} />
                    </ConnectionGuard>
                </ErrorBoundary>
            )
        case 'k8s':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.k8s', 'Kubernetes 页面渲染异常')} onClose={onClose}>
                    <K8sClient session={session} active={active} />
                </ErrorBoundary>
            )
        case 'redis':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.redis', 'Redis 页面渲染异常')} onClose={onClose}>
                    <ConnectionGuard
                        kind="redis"
                        id={session.id}
                        target={`${session.host}:${session.port}`}
                        onClose={onClose}
                    >
                        <RedisClient
                            session={session}
                            active={active}
                            onClose={onClose}
                            onDbChange={(id, db, dbSize) => onRedisDbChange?.(id, db, dbSize)}
                        />
                    </ConnectionGuard>
                </ErrorBoundary>
            )
        case 'mysql':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.mysql', 'MySQL 页面渲染异常')} onClose={onClose}>
                    <ConnectionGuard
                        kind="mysql"
                        id={session.id}
                        target={`${session.host}:${session.port}`}
                        onClose={onClose}
                    >
                        <MysqlClient
                            session={session}
                            active={active}
                            onClose={onClose}
                            onChange={(id, database) => onDbSelect?.('mysql', id, database)}
                        />
                    </ConnectionGuard>
                </ErrorBoundary>
            )
        case 'postgres':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.postgres', 'PostgreSQL 页面渲染异常')} onClose={onClose}>
                    <ConnectionGuard
                        kind="postgres"
                        id={session.id}
                        target={`${session.host}:${session.port}`}
                        onClose={onClose}
                    >
                        <PostgresClient
                            session={session}
                            active={active}
                            onClose={onClose}
                            onChange={(id, database) => onDbSelect?.('postgres', id, database)}
                        />
                    </ConnectionGuard>
                </ErrorBoundary>
            )
        case 'mqtt':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.mqtt', 'MQTT 页面渲染异常')} onClose={onClose}>
                    <ConnectionGuard
                        kind="mqtt"
                        id={session.id}
                        target={`${session.host}:${session.port}`}
                        onClose={onClose}
                    >
                        <MqttClient session={session} active={active} onClose={onClose} />
                    </ConnectionGuard>
                </ErrorBoundary>
            )
        case 'mongo':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.mongo', 'MongoDB 页面渲染异常')} onClose={onClose}>
                    <ConnectionGuard
                        kind="mongo"
                        id={session.id}
                        target={`${session.host}:${session.port}`}
                        onClose={onClose}
                    >
                        <MongoClient
                            session={session}
                            active={active}
                            onClose={onClose}
                            onChange={(id, database) => onDbSelect?.('mongo', id, database)}
                        />
                    </ConnectionGuard>
                </ErrorBoundary>
            )
        case 'sqlite':
            if (!session) return null
            return (
                <ErrorBoundary title={t('errorBoundary.sqlite', 'SQLite 页面渲染异常')} onClose={onClose}>
                    <SqliteClient session={session} active={active} onClose={onClose} />
                </ErrorBoundary>
            )
        case 'devtools':
            return (
                <ErrorBoundary title={t('errorBoundary.devtools', 'DevTools 页面渲染异常')} onClose={onClose}>
                    <DevTools active={active} onClose={onClose} />
                </ErrorBoundary>
            )
        case 'api':
            return (
                <ErrorBoundary title={t('errorBoundary.api', 'API 页面渲染异常')} onClose={onClose}>
                    <ApiClient active={active} onClose={onClose} />
                </ErrorBoundary>
            )
        case 'agent':
            if (!settings) return null
            return (
                <ErrorBoundary title={t('errorBoundary.agent', 'AI 智能体页面渲染异常')}>
                    <AgentPage
                        active={active}
                        settings={settings}
                        onOpenSettings={onOpenSettings}
                        onAwaitingApprovalChange={onAwaitingApprovalChange}
                    />
                </ErrorBoundary>
            )
        case 'wiki':
            if (!settings) return null
            return (
                <ErrorBoundary title={t('errorBoundary.wiki', 'Wiki 知识库渲染异常')} onClose={onClose}>
                    <WikiPage active={active} settings={settings} onUpdateSettings={onUpdateSettings} />
                </ErrorBoundary>
            )
        default:
            return null
        }
    }

    return <Suspense fallback={paneFallback}>{renderPane()}</Suspense>
}

export default memo(SessionPaneRenderer, (prev, next) => {
    // Only re-render a mounted pane when its own session/active/settings/drop state changes
    return (
        prev.kind === next.kind &&
        prev.session === next.session &&
        prev.active === next.active &&
        prev.nativeDrop === next.nativeDrop &&
        prev.settings === next.settings
    )
})
