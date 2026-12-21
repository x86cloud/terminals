import { BookOpen, FilePenLine, FileText, Folder, FolderTree, Globe, Search, Server, Wrench } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TimelineItem } from '../agentTypes'
import { Activity, Output } from './Activity'
import s from '../AgentPage.module.less'

type Props = Omit<Extract<TimelineItem, { kind: 'tool' }>, 'kind' | 'id'>
const tools = {
    local_read: [FileText, 'path'],
    local_write: [FilePenLine, 'path'],
    local_list: [Folder, 'path'],
    local_tree: [FolderTree, 'path'],
    wiki_read: [BookOpen, 'path'],
    wiki_write: [FilePenLine, 'path'],
    wiki_search: [Search, 'query'],
    wiki_ingest_raw: [BookOpen, 'title'],
    wiki_index: [BookOpen, ''],
    wiki_lint: [BookOpen, ''],
    web_search: [Search, 'query'],
    web_fetch: [Globe, 'url'],
    list_agents: [Server, ''],
} as const

function format(value: unknown): string {
    if (typeof value === 'string') return value
    return JSON.stringify(value, null, 2) ?? ''
}

// Keep formatting large results off the streaming path while the row is closed.
function ToolDetails({ tool, args, result, observation, error, status }: Props) {
    const { t } = useTranslation('agent')
    const output = format(result)
    const failed = status === 'failed'
    return <div className={s.outputPanel}>
        <div className={s.outputMeta}><code>{tool}</code><span>{t('subRun.' + status)}</span></div>
        {args != null && <Output label={t('activity.input')} value={format(args)} />}
        {error && <Output label={t('activity.error')} value={error} error />}
        {observation && observation !== error && observation !== output &&
            <Output label={t(failed ? 'activity.error' : output ? 'activity.summary' : 'activity.result')} value={observation} error={failed} />}
        {output && output !== error && <Output label={t('activity.result')} value={output} error={failed} />}
        {!error && !observation && !output && <div className={s.outputHint}>
            {t(status === 'running' ? 'terminal.running' : 'terminal.emptyOutput')}
        </div>}
    </div>
}

export default function ToolLine(props: Props) {
    const { t } = useTranslation('agent')
    const { tool, title, args, status, durationMs } = props
    const definition = Object.hasOwnProperty.call(tools, tool) ? tools[tool as keyof typeof tools] : undefined
    const target = definition && definition[1] ? args?.[definition[1]] : ''
    const label = definition && (target || !definition[1]) ? t('activity.tools.' + tool) : title || tool
    return <Activity icon={definition?.[0] || Wrench} label={label}
        subject={typeof target === 'string' ? target : undefined}
        status={props.error ? 'failed' : status} durationMs={durationMs}>
        <ToolDetails {...props} />
    </Activity>
}
