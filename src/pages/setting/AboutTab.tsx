import { useEffect, useState } from 'react'
import {
    ArrowUpRight, CalendarDays, CheckCircle2, ChevronDown, CircleAlert, CloudDownload,
    Copy, Cpu, GitBranch, History, Laptop, MessageSquare, RefreshCw, Rocket, SquareArrowOutUpRight, Star,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, Switch, toast } from '@/components/ui'
import AppLogo from '@/components/AppLogo'
import { API } from '@/api'
import type { AppVersionInfo } from '@/types'
import { checkUpdates, PROJECT_URL, useUpdateState } from '@/utils/updater'
import s from './AboutTab.module.less'

interface Props {
    autoCheck: boolean
    onAutoCheckChange: (enabled: boolean) => void
}

function formatDate(value: string, locale: string, time = false) {
    const date = new Date(value)
    if (!Number.isFinite(date.getTime())) return ''
    return new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium', ...(time && { timeStyle: 'short' }),
    }).format(date)
}

export default function AboutTab({ autoCheck, onAutoCheckChange }: Props) {
    const { t, i18n } = useTranslation('settings', { keyPrefix: 'about' })
    const [info, setInfo] = useState<AppVersionInfo>()
    const [versionError, setVersionError] = useState(false)
    const update = useUpdateState()
    const checking = update.status === 'checking'
    const failed = update.status === 'failed'
    const result = update.status === 'done' ? update.result : null
    const available = result?.hasUpdate
    const version = info?.version || result?.currentVersion
    const locale = i18n.resolvedLanguage || i18n.language

    useEffect(() => {
        let active = true
        API.getAppVersion()
            .then(value => { if (active) setInfo(value) })
            .catch(() => { if (active) setVersionError(true) })
        return () => { active = false }
    }, [])

    async function copy(text: string, message: string) {
        try {
            await navigator.clipboard.writeText(text)
            toast.success(message)
        } catch {
            toast.error(t('copyFailed'))
        }
    }

    const rows = [
        { icon: Laptop, label: t('platform'), value: info?.platform },
        { icon: Cpu, label: t('runtime'), value: info?.runtime },
        { icon: CalendarDays, label: t('buildDate'), value: info?.buildDate },
        { icon: GitBranch, label: t('commit'), value: info?.gitCommit },
    ]
    const links = [
        { icon: Star, label: t('project'), url: PROJECT_URL },
        { icon: History, label: t('releases'), url: PROJECT_URL + '/releases' },
        { icon: MessageSquare, label: t('feedback'), url: PROJECT_URL + '/issues' },
    ]
    const StatusIcon = failed ? CircleAlert : available ? Rocket : result ? CheckCircle2 : CloudDownload
    const title = checking ? t('checkingUpdate') : failed ? t('checkFailed')
        : available ? t('foundNewVersion', { version: result.latestVersion })
        : result ? t('alreadyLatest') : t('updates')

    return (
        <div className={s.root}>
            <header className={s.header}>
                <AppLogo size={58} />
                <div>
                    <div className={s.identity}>
                        <h2>xTerminal</h2>
                        {version && <span className={s.version}>{version}</span>}
                    </div>
                    <p>{t('description')}</p>
                </div>
            </header>

            <section className={s.card} aria-label={t('updates')}>
                <div className={s.statusRow}>
                    <div className={s.summary} role="status" aria-live="polite">
                        <span className={s.indicator} data-tone={failed ? 'error' : result && !available ? 'ok' : 'accent'}>
                            <StatusIcon size={19} />
                        </span>
                        <div>
                            <h3>{title}</h3>
                            {failed ? <p>{t('errors.' + update.error)}</p> : result ? (
                                <p>{t('checkTime', { time: formatDate(result.checkedAt, locale, true) })}</p>
                            ) : <p>{t('source')}</p>}
                        </div>
                    </div>
                    <div className={s.actions}>
                        {available && (
                            <Button variant="primary" icon={<ArrowUpRight size={15} />} onClick={() => void API.openBrowser(result.releaseUrl)}>
                                {t('viewDownload')}
                            </Button>
                        )}
                        <Button loading={checking} variant={result ? 'secondary' : 'primary'}
                            onClick={() => void checkUpdates()} icon={<RefreshCw size={14} />}>
                            {failed ? t('retry') : result ? t('recheck') : t('checkUpdate')}
                        </Button>
                    </div>
                </div>

                {result && available && (
                    <div className={s.release}>
                        <div className={s.releaseMeta}>
                            <span>{result.currentVersion} → {result.latestVersion}</span>
                            {result.publishedAt && <span>{t('published', { date: formatDate(result.publishedAt, locale) })}</span>}
                            <Button variant="link" size="sm" icon={<Copy size={13} />}
                                onClick={() => void copy(result.releaseUrl, t('copiedLink'))}>{t('copyLink')}</Button>
                        </div>
                        {result.releaseNotes ? (
                            <details open>
                                <summary><ChevronDown size={14} />{t('notes')}</summary>
                                <div className={s.notes} tabIndex={0}>{result.releaseNotes}</div>
                            </details>
                        ) : <p>{t('notesOnGitHub')}</p>}
                    </div>
                )}

                <div className={s.preference}>
                    <div>
                        <h3>{t('autoCheck')}</h3>
                        <p>{t('autoHint')}</p>
                    </div>
                    <Switch ariaLabel={t('autoCheck')} checked={autoCheck} onCheckedChange={onAutoCheckChange} />
                </div>
            </section>

            <section>
                <div className={s.heading}>
                    <h3>{t('systemInfo')}</h3>
                    <Button size="sm" variant="ghost" icon={<Copy size={13} />} disabled={!info}
                        onClick={() => void copy(['xTerminal ' + version, ...rows.filter(row => row.value)
                            .map(row => row.label + '  ' + row.value)].join('\n'), t('copiedInfo'))}>
                        {t('copyInfo')}
                    </Button>
                </div>
                {versionError ? <p role="alert">{t('versionError')}</p> : (
                    <dl className={s.grid}>
                        {rows.map(({ icon: Icon, label, value }) => (
                            <div key={label}>
                                <dt><Icon size={14} />{label}</dt>
                                <dd>{value || '—'}</dd>
                            </div>
                        ))}
                    </dl>
                )}
            </section>

            <nav className={s.links} aria-label={t('resources')}>
                {links.map(({ icon: Icon, label, url }) => (
                    <a key={url} href={url} onClick={event => {
                        event.preventDefault()
                        void API.openBrowser(url)
                    }}>
                        <Icon size={15} />{label}<SquareArrowOutUpRight size={12} />
                    </a>
                ))}
            </nav>
        </div>
    )
}
