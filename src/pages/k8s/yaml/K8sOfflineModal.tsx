import { useEffect, useState } from 'react'
import { Button, Checkbox, Modal, Tag, toast } from '@/components/ui'
import { AlertCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type { K8sOrchestrationRecord } from '@/types'

interface Props {
    open: boolean
    serverId: string
    record: K8sOrchestrationRecord | null
    onClose: () => void
    onOfflined: () => Promise<void> | void
}

export default function K8sOfflineModal({
    open,
    serverId,
    record,
    onClose,
    onOfflined,
}: Props) {
    const { t } = useTranslation(['k8s', 'common'])

    const [deleteLocal, setDeleteLocal] = useState(false)
    const [loading, setLoading] = useState(false)

    useEffect(() => {
        if (open) {
            setDeleteLocal(false)
            setLoading(false)
        }
    }, [open, record?.id])

    const handleConfirmOffline = async () => {
        if (!record) return
        setLoading(true)
        try {
            const results = await API.k8sOfflineOrchestration(serverId, record.id, deleteLocal)
            const failures = results?.filter((r) => r.action === 'failed') || []

            if (failures.length === 0) {
                toast.success(
                    t('k8s:yaml.offlineSuccess', {
                        name: record.name,
                        detail: deleteLocal
                            ? t('k8s:yaml.offlineDetailDeleted')
                            : t('k8s:yaml.offlineDetailMarked'),
                    }),
                    4000
                )
            } else {
                const failMsg = failures.map((f) => `${f.kind}/${f.name}: ${f.message}`).join('; ')
                toast.warning(t('k8s:yaml.offlinePartialFail', { failMsg }), 5000)
            }

            onClose()
            await onOfflined()
        } catch (err: any) {
            toast.error(t('k8s:yaml.offlineFail', { error: err.message || String(err) }))
        } finally {
            setLoading(false)
        }
    }

    return (
        <Modal
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--danger, #ff4d4f)' }}>
                    <AlertCircle size={18} />
                    <span>{t('k8s:yaml.offlineConfirmTitle')}</span>
                </div>
            }
            open={open}
            onOpenChange={(v) => { if (!v && !loading) onClose() }}
            footer={
                <>
                    <Button key="cancel" onClick={onClose} disabled={loading}>
                        {t('common:cancel')}
                    </Button>
                    <Button
                        key="confirm"
                        variant="danger"
                        loading={loading}
                        onClick={() => void handleConfirmOffline()}
                    >
                        {t('k8s:yaml.confirmOfflineBtn')}
                    </Button>
                </>
            }
        >
            <div style={{ padding: '10px 0' }}>
                <div style={{ marginBottom: 12, fontSize: 13.5, lineHeight: 1.6 }}>
                    {t('k8s:yaml.offlineConfirmQuestion', { name: record?.name })}
                </div>

                <div
                    style={{
                        padding: '10px 12px',
                        background: 'var(--bg-2)',
                        borderRadius: 6,
                        border: '1px solid var(--border)',
                        marginBottom: 16,
                    }}
                >
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}>
                        {t('k8s:yaml.offlineResourcesListLabel')}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {record?.resources && record.resources.length > 0 ? (
                            record.resources.map((res, idx) => (
                                <Tag key={`${res.kind}-${res.name}-${idx}`} tone="red">
                                    {res.kind}/{res.name}
                                </Tag>
                            ))
                        ) : (
                            <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>
                                {record?.resourcesSummary || t('k8s:yaml.noParsedResources')}
                            </span>
                        )}
                    </div>
                </div>

                <div style={{ marginTop: 12 }}>
                    <Checkbox
                        checked={deleteLocal}
                        onCheckedChange={setDeleteLocal}
                    >
                        <span style={{ fontWeight: 500 }}>{t('k8s:yaml.offlineAlsoDeleteLocal')}</span>
                    </Checkbox>
                    <div style={{ fontSize: 12, color: 'var(--text-faint)', marginTop: 4, marginLeft: 22 }}>
                        {t('k8s:yaml.offlineAlsoDeleteLocalTip')}
                    </div>
                </div>
            </div>
        </Modal>
    )
}
