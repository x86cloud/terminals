import { Brain } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { MarkdownViewer } from '@/components/common/MarkdownViewer'
import { Activity } from './Activity'
import s from '../AgentPage.module.less'

interface Props {
    text: string
    durationMs: number
    streaming?: boolean
}

export default function ThoughtBlock({ text, durationMs, streaming }: Props) {
    const { t } = useTranslation('agent')
    if (!text.trim() && !streaming) return null
    return <Activity icon={Brain} label={t(streaming ? 'thinking.running' : 'thinking.done')}
        status={streaming ? 'running' : 'completed'} durationMs={durationMs}>
        <MarkdownViewer content={text} streaming={streaming} variant="minimal" className={s.thoughtBody} />
    </Activity>
}
