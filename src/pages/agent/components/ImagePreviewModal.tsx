import { Modal } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import s from '../AgentPage.module.less'

interface Props {
    src: string | null
    onClose: () => void
}

export default function ImagePreviewModal({ src, onClose }: Props) {
    const { t } = useTranslation('agent')
    return (
        <Modal
            open={!!src}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={t('composer.imagePreviewTitle')}
            width="min(88vw, 900px)"
            footer={null}
            centered
        >
            {src && (
                <div className={s.lightboxWrap}>
                    <img
                        src={src}
                        alt={t('composer.imagePreviewAlt')}
                        className={s.lightboxImg}
                    />
                </div>
            )}
        </Modal>
    )
}
