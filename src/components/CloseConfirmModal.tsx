import { useState, useEffect } from 'react'
import { Minimize2, Power } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Modal, Button, Checkbox, Stack } from '@/components/ui'

export interface CloseConfirmModalProps {
    open: boolean
    onConfirm: (action: 'minimize' | 'quit', remember: boolean) => void
    onCancel: () => void
    afterClose?: () => void
}

export default function CloseConfirmModal({
    open,
    onConfirm,
    onCancel,
    afterClose,
}: CloseConfirmModalProps) {
    const { t } = useTranslation(['titlebar', 'common'])
    const [action, setAction] = useState<'minimize' | 'quit'>('minimize')
    const [remember, setRemember] = useState(false)

    useEffect(() => {
        if (!open) {
            setAction('minimize')
            setRemember(false)
            afterClose?.()
        }
    }, [open, afterClose])

    const handleOk = () => {
        onConfirm(action, remember)
    }

    return (
        <Modal
            open={open}
            onOpenChange={(next) => {
                if (!next) onCancel()
            }}
            width={440}
            centered
            closable={false}
            destroyOnClose
            footer={
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <Button onClick={onCancel}>{t('common:cancel')}</Button>
                    <Button variant="primary" onClick={handleOk}>
                        {t('common:ok')}
                    </Button>
                </div>
            }
        >
            <div style={{ padding: '4px 0' }}>
                <Stack gap={12}>
                    <div
                        onClick={() => setAction('minimize')}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '10px 12px',
                            borderRadius: 8,
                            border: `1px solid ${action === 'minimize' ? 'var(--accent)' : 'var(--border)'}`,
                            background: action === 'minimize' ? 'var(--accent-soft)' : 'var(--bg-2)',
                            cursor: 'pointer',
                            transition: 'all 0.2s ease',
                        }}
                    >
                        <input
                            type="radio"
                            checked={action === 'minimize'}
                            onChange={() => setAction('minimize')}
                            style={{ accentColor: 'var(--accent)' }}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                            <Minimize2 size={14} style={{ color: 'var(--accent)' }} />
                            <span>{t('titlebar:closeConfirm.minimize')}</span>
                        </div>
                    </div>

                    <div
                        onClick={() => setAction('quit')}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            padding: '10px 12px',
                            borderRadius: 8,
                            border: `1px solid ${action === 'quit' ? 'var(--accent)' : 'var(--border)'}`,
                            background: action === 'quit' ? 'var(--accent-soft)' : 'var(--bg-2)',
                            cursor: 'pointer',
                            transition: 'all 0.2s ease',
                        }}
                    >
                        <input
                            type="radio"
                            checked={action === 'quit'}
                            onChange={() => setAction('quit')}
                            style={{ accentColor: 'var(--accent)' }}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                            <Power size={14} style={{ color: 'var(--danger)' }} />
                            <span>{t('titlebar:closeConfirm.quit')}</span>
                        </div>
                    </div>
                </Stack>

                <div style={{ marginTop: 16, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                    <Checkbox checked={remember} onCheckedChange={setRemember}>
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                            {t('titlebar:closeConfirm.remember')}
                        </span>
                    </Checkbox>
                </div>
            </div>
        </Modal>
    )
}
