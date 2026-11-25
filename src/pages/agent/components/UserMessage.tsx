import React from 'react'
import s from '../AgentPage.module.less'

interface Props {
    content: string
}

const MENTION_RE = /(@(?:ssh|mysql|docker|k8s|redis|postgres|mongo):[^\s]+)/g
const MENTION_PREFIX_RE = /^@(?:ssh|mysql|docker|k8s|redis|postgres|mongo):/

export default function UserMessage({ content }: Props) {
    const parts = content.split(MENTION_RE)
    return (
        <div className={s.userRow}>
            <div className={s.userBubble}>
                {parts.map((part, idx) =>
                    MENTION_PREFIX_RE.test(part) ? (
                        <span key={idx} className={s.mentionTag}>
                            {part}
                        </span>
                    ) : (
                        <React.Fragment key={idx}>{part}</React.Fragment>
                    )
                )}
            </div>
        </div>
    )
}
