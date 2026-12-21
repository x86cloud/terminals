import { CircleCheck, CircleOff, Database, Inbox, LoaderCircle, ShieldAlert, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import css from './Workspace.module.less'

interface Connection {
    title: string
    host?: string
    port?: number
    connected: boolean
    reconnectState?: string
}

export function DbContextBar({ engine, session, path }: {
    engine: string
    session: Connection
    path: (string | undefined | null)[]
}) {
    const { t } = useTranslation('db')
    const state = session.reconnectState || (session.connected ? 'connected' : 'disconnected')
    const Icon = state === 'connected' ? CircleCheck : state === 'reconnecting' ? LoaderCircle : CircleOff
    const host = session.host ? session.host + ':' + session.port : session.title
    const label = path.filter(Boolean).join('  /  ')
    return (
        <footer className={css.context}>
            <b><Database size={13} />{engine}</b>
            <span className={css.host} title={host}>{session.title || host}</span>
            <strong title={label}>{label}</strong>
            <span data-state={state}><Icon size={13} />{t('workspace.' + state)}</span>
        </footer>
    )
}

export function DbNotice({ error, loading, children }: {
    error?: string
    loading?: boolean
    children?: React.ReactNode
}) {
    const { t } = useTranslation('db')
    const denied = error && /denied|permission|privilege|not authorized|42501|权限|拒绝/i.test(error)
    const Icon = loading ? LoaderCircle : denied ? ShieldAlert : error ? TriangleAlert : Inbox
    return <div role="status" className={css.notice} data-error={!!error} title={error}>
        <Icon size={15} className={loading ? css.spin : undefined} />
        {loading ? t('workspace.loading') : error ? t(denied ? 'workspace.denied' : 'workspace.failed') : children || t('workspace.empty')}
    </div>
}
