import React, { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Popover } from './Popover'
import { Button } from './Button'
import type { FloatingPlacement } from './floating'

export interface PopconfirmProps {
    title: React.ReactNode
    description?: React.ReactNode
    confirmText?: string
    cancelText?: string
    danger?: boolean
    placement?: FloatingPlacement
    disabled?: boolean
    onConfirm: () => void | Promise<void>
    onCancel?: () => void
    children: React.ReactNode
}

export function Popconfirm({
    title,
    description,
    confirmText,
    cancelText,
    danger = false,
    placement = 'top-end',
    disabled = false,
    onConfirm,
    onCancel,
    children,
}: PopconfirmProps) {
    const { t } = useTranslation('common')
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)

    if (disabled) return <>{children}</>

    const handleConfirm = async () => {
        try {
            setBusy(true)
            await onConfirm()
            setOpen(false)
        } finally {
            setBusy(false)
        }
    }

    const handleCancel = () => {
        setOpen(false)
        onCancel?.()
    }

    return (
        <Popover
            open={open}
            onOpenChange={setOpen}
            placement={placement}
            content={
                <div style={{ minWidth: 190, maxWidth: 280 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                        <AlertTriangle
                            size={15}
                            style={{ color: danger ? 'var(--danger)' : 'var(--warn)', flexShrink: 0, marginTop: 2 }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 500, fontSize: 13, lineHeight: 1.4 }}>{title}</div>
                            {description && (
                                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4, lineHeight: 1.4 }}>
                                    {description}
                                </div>
                            )}
                        </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 10 }}>
                        <Button size="sm" variant="secondary" onClick={handleCancel} disabled={busy}>
                            {cancelText || t('cancel')}
                        </Button>
                        <Button
                            size="sm"
                            variant={danger ? 'danger' : 'primary'}
                            loading={busy}
                            onClick={handleConfirm}
                        >
                            {confirmText || t('ok')}
                        </Button>
                    </div>
                </div>
            }
        >
            {children}
        </Popover>
    )
}
