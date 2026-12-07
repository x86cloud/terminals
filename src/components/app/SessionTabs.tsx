import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart2, BookOpen, Bot, Link as LinkIcon } from 'lucide-react'
import ClientIcon from '@/components/ClientIcon'
import TabBar, { TabItem } from '@/components/common/TabBar'
import { ConnType } from '@/types'
import { useSession } from '@/contexts/SessionContext'
import s from './SessionTabs.module.less'

export default function SessionTabs() {
    const { t } = useTranslation('sidebar')
    const {
        sessions,
        tools,
        activeTarget,
        detachedKeys,
        sidebarOpen,
        activateTab,
        closeSession,
        closeTool,
        detachTab,
    } = useSession()

    const activeKey = useMemo(() => {
        if (!activeTarget) return ''
        if (activeTarget.kind === 'devtools') return 'devtools'
        if (activeTarget.kind === 'api') return 'api'
        if (activeTarget.kind === 'agent') return 'agent'
        if (activeTarget.kind === 'wiki') return 'wiki'
        return `${activeTarget.kind}:${activeTarget.id}`
    }, [activeTarget])

    const items: TabItem[] = useMemo(() => {
        const list: TabItem[] = []

        if (tools.agent.open) {
            list.push({
                key: 'agent',
                label: t('tools.agent', 'AI 智能体'),
                icon: <Bot size={15} />,
                dotStatus: tools.agent.awaitingApproval ? 'reconnecting' : undefined,
                closable: false,
                detachable: false,
            })
        }

        sessions.ssh.forEach((s) => {
            if (detachedKeys.has(`ssh:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `ssh:${s.id}`,
                label: s.title,
                icon: <ClientIcon kind="ssh" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.docker.forEach((s) => {
            if (detachedKeys.has(`docker:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `docker:${s.id}`,
                label: s.title,
                icon: <ClientIcon kind="docker" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.k8s.forEach((s) => {
            if (detachedKeys.has(`k8s:${s.id}`)) return
            list.push({
                key: `k8s:${s.id}`,
                label: s.title,
                icon: <ClientIcon kind="k8s" size={16} />,
                dotOn: s.connected,
                closable: true,
                detachable: true,
            })
        })

        sessions.redis.forEach((s) => {
            if (detachedKeys.has(`redis:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `redis:${s.id}`,
                label: `${s.title} · DB${s.db}`,
                icon: <ClientIcon kind="redis" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.mysql.forEach((s) => {
            if (detachedKeys.has(`mysql:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `mysql:${s.id}`,
                label: s.database ? `${s.title} · ${s.database}` : s.title,
                icon: <ClientIcon kind="mysql" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.postgres.forEach((s) => {
            if (detachedKeys.has(`postgres:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `postgres:${s.id}`,
                label: s.database ? `${s.title} · ${s.database}` : s.title,
                icon: <ClientIcon kind="postgres" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.mqtt.forEach((s) => {
            if (detachedKeys.has(`mqtt:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `mqtt:${s.id}`,
                label: s.title || `${s.host}:${s.port}`,
                icon: <ClientIcon kind="mqtt" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.mongo.forEach((s) => {
            if (detachedKeys.has(`mongo:${s.id}`)) return
            const dotStatus =
                s.reconnectState ?? (s.connected ? 'connected' : 'disconnected')
            list.push({
                key: `mongo:${s.id}`,
                label: s.database ? `${s.title} · ${s.database}` : s.title,
                icon: <ClientIcon kind="mongo" size={16} />,
                dotOn: s.connected,
                dotStatus,
                closable: true,
                detachable: true,
            })
        })

        sessions.sqlite.forEach((s) => {
            if (detachedKeys.has(`sqlite:${s.id}`)) return
            list.push({
                key: `sqlite:${s.id}`,
                label: s.title,
                icon: <ClientIcon kind="sqlite" size={16} />,
                dotOn: true,
                closable: true,
                detachable: true,
            })
        })

        if (tools.devtools.open && !detachedKeys.has('devtools')) {
            list.push({
                key: 'devtools',
                label: t('tools.devTools', '开发工具'),
                icon: <BarChart2 size={15} />,
                closable: true,
                detachable: true,
            })
        }

        if (tools.api.open && !detachedKeys.has('api')) {
            list.push({
                key: 'api',
                label: t('tools.apiDebug', 'API 调试'),
                icon: <LinkIcon size={15} />,
                closable: true,
                detachable: true,
            })
        }

        if (tools.wiki.open && !detachedKeys.has('wiki')) {
            list.push({
                key: 'wiki',
                label: t('tools.wiki', '知识库'),
                icon: <BookOpen size={15} />,
                closable: true,
                detachable: true,
            })
        }

        return list
    }, [sessions, tools, detachedKeys, t])

    const handleChange = (key: string) => {
        if (key === 'devtools') {
            activateTab('devtools')
            return
        }
        if (key === 'api') {
            activateTab('api')
            return
        }
        if (key === 'agent') {
            activateTab('agent')
            return
        }
        if (key === 'wiki') {
            activateTab('wiki')
            return
        }

        const colonIdx = key.indexOf(':')
        if (colonIdx > 0) {
            const kind = key.slice(0, colonIdx) as ConnType
            const id = key.slice(colonIdx + 1)
            activateTab(kind, id)
        }
    }

    const handleClose = (key: string) => {
        if (key === 'devtools') {
            closeTool('devtools')
            return
        }
        if (key === 'api') {
            closeTool('api')
            return
        }
        if (key === 'agent') {
            return
        }
        if (key === 'wiki') {
            closeTool('wiki')
            return
        }

        const colonIdx = key.indexOf(':')
        if (colonIdx > 0) {
            const kind = key.slice(0, colonIdx) as ConnType
            const id = key.slice(colonIdx + 1)
            void closeSession(kind, id)
        }
    }

    const handleDetach = (key: string, pos?: { screenX: number; screenY: number }) => {
        if (key === 'agent') return
        if (key === 'devtools' || key === 'api' || key === 'wiki') {
            void detachTab(key, null, pos)
            return
        }
        const colonIdx = key.indexOf(':')
        if (colonIdx > 0) {
            const kind = key.slice(0, colonIdx) as ConnType
            const id = key.slice(colonIdx + 1)
            void detachTab(kind, id, pos)
        }
    }

    if (items.length === 0) {
        return null
    }

    return (
        <div className={s.headerBar}>
            <TabBar
                items={items}
                activeKey={activeKey}
                onChange={handleChange}
                onClose={handleClose}
                onDetach={handleDetach}
                size="middle"
                variant="chrome"
                insetLeft={sidebarOpen}
            />
        </div>
    )
}
