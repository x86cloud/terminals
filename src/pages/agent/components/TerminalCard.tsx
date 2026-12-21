import { Database, Terminal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TimelineItem } from '../agentTypes'
import { Activity, CopyButton, Output } from './Activity'
import s from '../AgentPage.module.less'

type Props = Omit<Extract<TimelineItem, { kind: 'exec' }>, 'id' | 'kind'>

export default function TerminalCard({ command, sql, reason, stdout, stderr, exitCode, durationMs, truncated, status }: Props) {
    const { t } = useTranslation('agent')
    const state = status === 'completed' && exitCode !== 0 ? 'failed' : status
    const label = t(sql ? 'activity.sql' : 'activity.command')
    return <Activity icon={sql ? Database : Terminal} label={label} subject={command} status={state}
        durationMs={durationMs} action={command && <CopyButton label={t('terminal.copyCommand')} value={command} />}>
        <div className={s.outputPanel}>
            <div className={s.outputMeta}>
                <span>{reason || label}</span>
                <span data-error={state === 'failed'}>
                    {state === 'running' || state === 'cancelled' || exitCode < 0 ? t('subRun.' + state) : 'exit ' + exitCode}
                </span>
            </div>
            {command && <pre className={s.command}>{command}</pre>}
            <Output label={t('activity.stdout')} value={stdout} />
            <Output label={t('activity.stderr')} value={stderr} error />
            {!stdout && !stderr && <div className={s.outputHint}>
                {t(status === 'running' ? 'terminal.running' : 'terminal.emptyOutput')}
            </div>}
            {truncated && <div className={s.outputHint}>{t('terminal.truncated')}</div>}
        </div>
    </Activity>
}
