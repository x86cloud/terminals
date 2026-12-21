import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ImagePreviewModal from './ImagePreviewModal'
import s from '../AgentPage.module.less'

interface Props {
    content: string
    images?: string[]
}

const MENTION_RE = /(@(?:ssh|mysql|docker|k8s|redis|postgres|mongo):[^\s]+)/g
const MENTION_PREFIX_RE = /^@(?:ssh|mysql|docker|k8s|redis|postgres|mongo):/

export default function UserMessage({ content, images }: Props) {
    const { t } = useTranslation('agent')
    const [previewSrc, setPreviewSrc] = useState<string | null>(null)
    const parts = content ? content.split(MENTION_RE) : []
    const hasImages = !!images && images.length > 0

    return (
        <div className={s.userRow}>
            <div className={`${s.userBubble}${!content && hasImages ? ' ' + s.userBubbleImagesOnly : ''}`}>
                {hasImages && (
                    <div className={`${s.userImageGrid}${images.length === 1 ? ' ' + s.single : ''}`}>
                        {images.map((src, idx) => (
                            <button
                                key={`${idx}_${src.length}`}
                                type="button"
                                className={s.userImageThumbBtn}
                                onClick={() => setPreviewSrc(src)}
                                title={t('composer.imagePreviewTitle')}
                            >
                                <img
                                    src={src}
                                    alt={t('composer.imageAlt', { index: idx + 1 })}
                                    className={s.userImageThumb}
                                    loading="lazy"
                                />
                            </button>
                        ))}
                    </div>
                )}
                {content && (
                    <div className={hasImages ? s.userTextBlock : undefined}>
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
                )}
            </div>
            <ImagePreviewModal src={previewSrc} onClose={() => setPreviewSrc(null)} />
        </div>
    )
}
