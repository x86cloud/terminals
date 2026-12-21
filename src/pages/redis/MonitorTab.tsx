import { Button } from '@/components/ui'
import { Activity, RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { RedisMonitorInfo } from '@/types'
import m from '@/pages/redis/MonitorTab.module.less'

function Metric({ label, value }: { label: string; value: any }) {
    return (
        <div className={m.metric}>
            <span className={m.metricLabel}>{label}</span>
            <span className={m.metricValue}>{value !== undefined && value !== null && value !== '' ? String(value) : '-'}</span>
        </div>
    )
}

export default function MonitorTab({
    monitor,
    refreshMonitor,
}: {
    monitor: RedisMonitorInfo | null
    refreshMonitor: () => Promise<void>
}) {
    const { t } = useTranslation('redis')
    const lookups = monitor ? monitor.hits + monitor.misses : 0
    const rate = monitor && lookups > 0 ? 100 * monitor.hits / lookups : null

    return (
        <div className={m.panel}>
            <div className={m.toolbarRow}>
                <h3><Activity size={16} />{t('monitor.summary')}</h3>
                <Button size="sm" icon={<RotateCw size={12} />} onClick={refreshMonitor}>
                    {t('monitor.refresh')}
                </Button>
            </div>
            {monitor && (
                <>
                    <div className={m.monitorGrid}>
                        <Metric label={t('monitor.version')} value={monitor.version} />
                        <Metric label={t('monitor.memoryUsed')} value={monitor.memoryUsed} />
                        <Metric label={t('monitor.connectedClients')} value={monitor.connectedClients} />
                        <Metric label={t('monitor.uptime')} value={monitor.uptimeDays != null && monitor.uptimeDays !== '' ? t('monitor.uptimeDays', { days: monitor.uptimeDays }) : '-'} />
                    </div>
                    <div className={m.sections}>
                        <section>
                            <h3>{t('monitor.cache')}</h3>
                            <div className={m.chart}>
                                <div className={m.ring} style={{background:rate == null ? undefined
                                    : 'conic-gradient(var(--accent) ' + rate + '%, var(--bg-3) 0)'}}>
                                    <div><b>{rate == null ? '—' : rate.toFixed(1) + '%'}</b>{t('monitor.rate')}</div>
                                </div>
                                <div>
                                    <Metric label={t('monitor.hits')} value={monitor.hits?.toLocaleString()} />
                                    <Metric label={t('monitor.misses')} value={monitor.misses?.toLocaleString()} />
                                </div>
                            </div>
                        </section>
                        <section>
                            <h3>{t('monitor.pool')}</h3>
                            <Metric label={t('monitor.totalConns')} value={monitor.totalConns} />
                            <Metric label={t('monitor.idleConns')} value={monitor.idleConns} />
                            <Metric label={t('monitor.staleConns')} value={monitor.staleConns} />
                            <Metric label={t('monitor.timeouts')} value={monitor.timeouts} />
                        </section>
                    </div>
                    <div className={m.monitorGrid}>
                        <Metric label={t('monitor.breaker')} value={monitor.breaker} />
                        <Metric label={t('monitor.mode')} value={monitor.mode} />
                        <Metric label={t('monitor.serialization')} value={monitor.serialization} />
                    </div>
                </>
            )}
        </div>
    )
}
