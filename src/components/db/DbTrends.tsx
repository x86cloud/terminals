import { Activity, Gauge, Timer, UsersRound, Zap } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DbNotice } from './Workspace'
import type { Point } from './hooks/useDbMonitor'
import css from './DbTrends.module.less'

type Field = 'connections' | 'rate' | 'added' | 'hit'
function Trend({ points, field }: { points: Point[]; field: Field }) {
    const values = points.map(p => p[field])
    const max = Math.max(1, ...values.map(v => v ?? 0))
    const span = points[points.length - 1].time - points[0].time || 1
    let path = ''
    const dots = points.map((p, i) => {
        const value = values[i]
        if (value == null) return null
        const x = points.length === 1 ? 195 : 4 + 191 * (p.time - points[0].time) / span
        const y = 31 - 26 * value / max
        path += (p.gap || values[i-1] == null ? 'M' : 'L') + x + ' ' + y
        return <circle key={i} cx={x} cy={y} r={i === points.length - 1 ? 3 : 1.6} fill="currentColor">
            <title>{new Date(p.time).toLocaleTimeString()} · {+value.toFixed(2)}</title>
        </circle>
    })
    return <svg aria-hidden="true" viewBox="0 0 200 36" preserveAspectRatio="none">
        <path d="M0 31 H200 M0 5 H200" stroke="currentColor" strokeOpacity=".2" strokeDasharray="3 3" />
        <path d={path} stroke="currentColor" strokeWidth="1.8" vectorEffect="non-scaling-stroke" fill="none" />
        {dots}
    </svg>
}

export default function DbTrends({ history, error, busy, mysql, extra }: {
    history: Point[]
    error: string
    busy: boolean
    mysql?: boolean
    extra: React.ReactNode
}) {
    const { t } = useTranslation('db')
    const last = history[history.length - 1]
    const current = error ? undefined : last
    function card(field: Field, label: string, icon: React.ReactNode, unit = '') {
        const n = current?.[field]
        return <div className={css.card} data-metric={field}>
            <div>{icon}{label}</div>
            <strong>{n == null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: 2 }) + unit}</strong>
            {last && <Trend points={history} field={field} />}
        </div>
    }
    return <section className={css.trends}>
        <div className={css.line}>
            <Activity size={14} />
            {last ? t('workspace.updated', { time: new Date(last.time).toLocaleTimeString() }) : t('workspace.noSample')}
            {busy && <span>{t('workspace.loading')}</span>}
            {history.some((p, i) => i && p.gap) && <span>{t('workspace.gap')}</span>}
        </div>
        {error && <DbNotice error={error} />}
        <div className={css.grid}>
            {card('connections', t(mysql ? 'workspace.connections' : 'workspace.active'), <UsersRound size={14} />)}
            {card('rate', mysql ? 'QPS' : 'TPS', <Zap size={14} />)}
            {mysql ? card('added', t('workspace.slowAdded'), <Timer size={14} />)
                : card('hit', t('postgres.status.cacheHit'), <Gauge size={14} />, '%')}
        </div>
        <div className={css.meta}>{extra}</div>
    </section>
}
