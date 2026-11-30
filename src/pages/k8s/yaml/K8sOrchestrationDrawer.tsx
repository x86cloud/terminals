import { useState, useEffect, useMemo, useCallback } from 'react'
import { Button, Drawer, Input, Space, Tag, App } from 'antd'
import { Copy, Layers, Play, RotateCcw, Sparkles, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CodeEditor from '@/components/CodeEditor'
import { API } from '@/api'
import { copyText } from '@/utils'
import type { K8sOrchestrationRecord } from '@/types'
import K8sYamlAiPanel from '../components/K8sYamlAiPanel'

const DEFAULT_ORCHESTRATION_TEMPLATE = (namespace: string) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: demo-app
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
  labels:
    app: demo-app
spec:
  replicas: 2
  selector:
    matchLabels:
      app: demo-app
  template:
    metadata:
      labels:
        app: demo-app
    spec:
      containers:
      - name: web
        image: nginx:alpine
        ports:
        - containerPort: 80
---
apiVersion: v1
kind: Service
metadata:
  name: demo-app-service
  namespace: ${namespace && namespace !== '_all' ? namespace : 'default'}
spec:
  type: ClusterIP
  selector:
    app: demo-app
  ports:
  - port: 80
    targetPort: 80
`

interface Props {
    open: boolean
    serverId: string
    currentNamespace: string
    editingRecord: K8sOrchestrationRecord | null
    onClose: () => void
    onApplied: () => Promise<void> | void
}

export default function K8sOrchestrationDrawer({
    open,
    serverId,
    currentNamespace,
    editingRecord,
    onClose,
    onApplied,
}: Props) {
    const { t } = useTranslation(['k8s', 'common'])
    const { message } = App.useApp()

    const [formName, setFormName] = useState('')
    const [formYaml, setFormYaml] = useState('')
    const [saving, setSaving] = useState(false)
    const [aiPanelOpen, setAiPanelOpen] = useState(false)
    const [aiGenerating, setAiGenerating] = useState(false)
    const [preAiSnapshot, setPreAiSnapshot] = useState<{
        formYaml: string
        formName: string
    } | null>(null)

    const defaultTargetNs =
        currentNamespace && currentNamespace !== '_all' ? currentNamespace : 'default'

    useEffect(() => {
        if (!open) return
        if (!editingRecord) {
            setFormName('')
            setFormYaml(DEFAULT_ORCHESTRATION_TEMPLATE(defaultTargetNs))
        } else {
            setFormName(editingRecord.name)
            setFormYaml(editingRecord.yamlContent || '')
        }
        setAiPanelOpen(false)
        setAiGenerating(false)
        setPreAiSnapshot(null)
    }, [open, editingRecord, defaultTargetNs])

    const hasCustomYaml = useMemo(() => {
        const trimmed = formYaml.trim()
        return Boolean(
            editingRecord ||
                (trimmed && trimmed !== DEFAULT_ORCHESTRATION_TEMPLATE(defaultTargetNs).trim())
        )
    }, [editingRecord, formYaml, defaultTargetNs])

    const handleAiBeginGenerate = useCallback(() => {
        setPreAiSnapshot({ formYaml, formName })
        const canAutoRename = !editingRecord && !formName.trim()
        return { canAutoRename }
    }, [formYaml, formName, editingRecord])

    const handleAiStreamUpdate = useCallback(
        (nextYaml: string, nextStackName?: string, canAutoRename?: boolean) => {
            setFormYaml(nextYaml)
            if (canAutoRename && nextStackName) {
                setFormName(nextStackName)
            }
        },
        []
    )

    const handleUndoAi = () => {
        if (!preAiSnapshot || aiGenerating) return
        setFormYaml(preAiSnapshot.formYaml)
        setFormName(preAiSnapshot.formName)
        setPreAiSnapshot(null)
        message.info(t('k8s:yaml.aiUndoSuccess', { defaultValue: '已回退至 AI 生成前的内容' }))
    }

    const handleSaveAndApply = async () => {
        const trimmedName = formName.trim()
        const trimmedYaml = formYaml.trim()

        if (!trimmedName) {
            message.warning(t('k8s:yaml.reqName'))
            return
        }
        if (!trimmedYaml) {
            message.warning(t('k8s:yaml.reqYaml'))
            return
        }

        setSaving(true)
        try {
            const payload: K8sOrchestrationRecord = {
                id: editingRecord?.id || '',
                serverId,
                name: trimmedName,
                namespace: editingRecord?.namespace || defaultTargetNs,
                yamlContent: trimmedYaml,
                status: 'deployed',
                resources: null,
                resourcesSummary: '',
                createdAt: editingRecord?.createdAt || '',
                updatedAt: '',
            }

            const results = await API.k8sApplyOrchestration(serverId, payload)
            if (!results || results.length === 0) {
                message.warning(t('k8s:yaml.invalidYaml'))
                return
            }

            const failures = results.filter((r) => r.action === 'failed')
            const successes = results.filter((r) => r.action !== 'failed')

            if (failures.length === 0) {
                message.success(
                    t('k8s:yaml.deploySuccess', { name: trimmedName, count: successes.length })
                )
            } else if (successes.length === 0) {
                const detail = failures
                    .map((r) => `${r.kind}/${r.name || t('common:unknown')}: ${r.message}`)
                    .join('; ')
                message.error(t('k8s:yaml.deployFail', { detail }), 6)
                return
            } else {
                message.warning(
                    t('k8s:yaml.deployPartial', {
                        successCount: successes.length,
                        failCount: failures.length,
                    }),
                    5
                )
            }

            onClose()
            await onApplied()
        } catch (err: any) {
            message.error(t('k8s:yaml.deployFail', { detail: err.message || String(err) }), 6)
        } finally {
            setSaving(false)
        }
    }

    return (
        <Drawer
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Layers size={16} color="var(--accent)" />
                    <span>
                        {editingRecord
                            ? t('k8s:yaml.drawerTitleEdit', {
                                  name: formName || editingRecord.name,
                              })
                            : t('k8s:yaml.drawerTitleNew')}
                    </span>
                    {editingRecord && (
                        <Tag
                            color={editingRecord.status === 'deployed' ? 'success' : 'default'}
                            style={{ marginLeft: 4 }}
                        >
                            {editingRecord.status === 'deployed'
                                ? t('k8s:yaml.statusDeployed')
                                : t('k8s:yaml.statusOffline')}
                        </Tag>
                    )}
                </div>
            }
            width={860}
            open={open}
            onClose={() => !saving && !aiGenerating && onClose()}
            extra={
                <Space size={8}>
                    <Button
                        size="small"
                        icon={<RotateCcw size={12} />}
                        disabled={saving || aiGenerating}
                        onClick={() => setFormYaml('')}
                    >
                        {t('common:clear')}
                    </Button>
                    <Button
                        size="small"
                        icon={<Copy size={12} />}
                        onClick={async () => {
                            if (!formYaml) {
                                message.info(t('k8s:yaml.noYamlToCopy'))
                                return
                            }
                            if (await copyText(formYaml)) {
                                message.success(t('k8s:yaml.copiedYaml'))
                            }
                        }}
                    >
                        {t('common:copy')}
                    </Button>
                </Space>
            }
            footer={
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '6px 0' }}>
                    <Button onClick={onClose} disabled={saving || aiGenerating}>
                        {t('common:cancel')}
                    </Button>
                    <Button
                        type="primary"
                        icon={<Play size={13} />}
                        loading={saving}
                        disabled={aiGenerating}
                        style={{
                            background: 'var(--ok, #52c41a)',
                            borderColor: 'var(--ok, #52c41a)',
                        }}
                        onClick={() => void handleSaveAndApply()}
                    >
                        {saving
                            ? t('k8s:yaml.validatingAndDeploying')
                            : editingRecord?.status === 'deployed'
                              ? t('k8s:yaml.saveAndRedeploy')
                              : t('k8s:yaml.saveAndDeploy')}
                    </Button>
                </div>
            }
        >
            <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 12 }}>
                <div>
                    <div style={{ marginBottom: 6, fontSize: 13, fontWeight: 500 }}>
                        {t('k8s:yaml.nameRequired')}{' '}
                        <span style={{ color: 'var(--danger, #ff4d4f)' }}>*</span>
                    </div>
                    <Input
                        placeholder={t('k8s:yaml.nameExamplePlaceholder')}
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                    />
                </div>

                <div style={{ flex: 1, minHeight: 480, display: 'flex', flexDirection: 'column' }}>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginBottom: 6,
                        }}
                    >
                        <span style={{ fontSize: 13, fontWeight: 500 }}>
                            {t('k8s:yaml.yamlFileRequired')}
                            <span style={{ color: 'var(--danger, #ff4d4f)' }}>*</span>
                        </span>
                        <Space size={8}>
                            {preAiSnapshot && !aiGenerating && (
                                <Button size="small" icon={<Undo2 size={12} />} onClick={handleUndoAi}>
                                    {t('k8s:yaml.aiUndoBtn', { defaultValue: '回退生成前内容' })}
                                </Button>
                            )}
                            <Button
                                size="small"
                                type={aiPanelOpen ? 'primary' : 'default'}
                                ghost={aiPanelOpen}
                                icon={<Sparkles size={12} />}
                                disabled={saving || aiGenerating}
                                onClick={() => setAiPanelOpen((v) => !v)}
                            >
                                {t('k8s:yaml.aiGenerateBtn')}
                            </Button>
                        </Space>
                    </div>
                    <K8sYamlAiPanel
                        open={aiPanelOpen}
                        serverId={serverId}
                        initialNamespace={defaultTargetNs}
                        hasCustomYaml={hasCustomYaml}
                        currentYaml={formYaml}
                        currentName={formName}
                        onBeginGenerate={handleAiBeginGenerate}
                        onStreamUpdate={handleAiStreamUpdate}
                        onGeneratingChange={setAiGenerating}
                        onClose={() => setAiPanelOpen(false)}
                    />
                    <CodeEditor
                        value={formYaml}
                        onChange={setFormYaml}
                        lang="yaml"
                        bordered
                        height="100%"
                        minHeight="480px"
                        placeholder={t('k8s:yaml.editorInputPlaceholder')}
                    />
                </div>
            </div>
        </Drawer>
    )
}
