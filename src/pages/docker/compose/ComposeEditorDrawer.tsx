import { useState, useEffect, useCallback, useMemo } from 'react'
import { Layers, Check, Copy, Sparkles, RotateCcw, Undo2, Save } from 'lucide-react'
import {
    Drawer,
    Button,
    Input,
    Inline,
    Stack,
    Tag,
    Tooltip,
    Switch,
    Modal,
    toast,
} from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { API, subscribe } from '@/api'
import { copyText } from '@/utils'
import CodeEditor from '@/components/CodeEditor'
import type { DockerComposeRecord } from '@/types'
import ComposeAiPanel from '../components/ComposeAiPanel'
import ComposeEnvPanel from './ComposeEnvPanel'
import {
    buildExternalComposeYaml,
    DEFAULT_COMPOSE_NAME,
    DEFAULT_COMPOSE_YAML,
    scanEnvVarsFromYaml,
    type MergedComposeItem,
} from './composeEnvUtils'

interface Props {
    open: boolean
    serverId: string
    editingItem: MergedComposeItem | null
    copiedId: string | null
    onCopyUuid: (uuid: string) => void
    onClose: () => void
    onSaved: () => void
}

export default function ComposeEditorDrawer({
    open,
    serverId,
    editingItem,
    copiedId,
    onCopyUuid,
    onClose,
    onSaved,
}: Props) {
    const { t } = useTranslation(['docker', 'common'])

    const [currentRecordId, setCurrentRecordId] = useState<string | null>(null)
    const [projectName, setProjectName] = useState(DEFAULT_COMPOSE_NAME)
    const [yamlContent, setYamlContent] = useState(DEFAULT_COMPOSE_YAML)
    const [envScanYaml, setEnvScanYaml] = useState(DEFAULT_COMPOSE_YAML)
    const [envVars, setEnvVars] = useState<Record<string, string>>({})
    const [forcePull, setForcePull] = useState(false)
    const [recreate, setRecreate] = useState(false)
    const [removeOrphans, setRemoveOrphans] = useState(true)
    const [deployProgress, setDeployProgress] = useState('')
    const [updating, setUpdating] = useState(false)
    const [savingDraft, setSavingDraft] = useState(false)
    const [aiPanelOpen, setAiPanelOpen] = useState(false)
    const [aiGenerating, setAiGenerating] = useState(false)
    const [preAiSnapshot, setPreAiSnapshot] = useState<{
        yamlContent: string
        projectName: string
    } | null>(null)
    const [deployErrorModal, setDeployErrorModal] = useState<{ open: boolean; error: string }>({
        open: false,
        error: '',
    })

    useEffect(() => {
        if (!open) return
        if (!editingItem) {
            setCurrentRecordId(null)
            setProjectName(DEFAULT_COMPOSE_NAME)
            setYamlContent(DEFAULT_COMPOSE_YAML)
            setEnvScanYaml(DEFAULT_COMPOSE_YAML)
            setEnvVars({})
        } else {
            setCurrentRecordId(editingItem.id || null)
            setProjectName(editingItem.name)
            const initialYaml = editingItem.localRecord?.yamlContent
                ? editingItem.localRecord.yamlContent
                : buildExternalComposeYaml(editingItem.name, editingItem.services)
            setYamlContent(initialYaml)
            setEnvScanYaml(initialYaml)
            const loadedEnv: Record<string, string> = {}
            if (editingItem.localRecord?.envVars) {
                for (const [k, v] of Object.entries(editingItem.localRecord.envVars)) {
                    if (v !== undefined && v !== null) {
                        loadedEnv[k] = v
                    }
                }
            }
            setEnvVars(loadedEnv)
        }
        setForcePull(false)
        setRecreate(false)
        setRemoveOrphans(true)
        setDeployProgress('')
        setAiPanelOpen(false)
        setAiGenerating(false)
        setPreAiSnapshot(null)
    }, [open, editingItem])

    // Debounce env var scanning (~250ms) while AI is streaming to avoid regex rescan per frame
    useEffect(() => {
        if (!aiGenerating) {
            setEnvScanYaml(yamlContent)
            return
        }
        const timer = setTimeout(() => {
            setEnvScanYaml(yamlContent)
        }, 250)
        return () => clearTimeout(timer)
    }, [yamlContent, aiGenerating])

    const scannedEnvVars = useMemo(() => scanEnvVarsFromYaml(envScanYaml), [envScanYaml])

    const hasCustomYaml = useMemo(() => {
        const trimmed = yamlContent.trim()
        return Boolean(currentRecordId || (trimmed && trimmed !== DEFAULT_COMPOSE_YAML.trim()))
    }, [currentRecordId, yamlContent])

    const handleAiBeginGenerate = useCallback(() => {
        setPreAiSnapshot({ yamlContent, projectName })
        const trimmedName = projectName.trim()
        const canAutoRenameProject =
            !currentRecordId && (!trimmedName || trimmedName === DEFAULT_COMPOSE_NAME)
        return { canAutoRenameProject }
    }, [yamlContent, projectName, currentRecordId])

    const handleAiStreamUpdate = useCallback(
        (nextYaml: string, nextProjectName?: string, canAutoRename?: boolean) => {
            setYamlContent(nextYaml)
            if (canAutoRename && nextProjectName) {
                setProjectName(nextProjectName)
            }
        },
        []
    )

    const handleUndoAi = () => {
        if (!preAiSnapshot || aiGenerating) return
        setYamlContent(preAiSnapshot.yamlContent)
        setProjectName(preAiSnapshot.projectName)
        setPreAiSnapshot(null)
        toast.info(t('compose.aiUndoSuccess', { defaultValue: '已回退至 AI 生成前的内容' }))
    }

    const buildRecord = (): DockerComposeRecord | null => {
        const cleanName = projectName.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '')
        if (!cleanName) {
            toast.warning(t('compose.reqProjectName', { defaultValue: '请输入有效的项目名称 (Project Name)' }))
            return null
        }
        if (!yamlContent.trim()) {
            toast.warning(t('compose.reqYaml', { defaultValue: '请输入 docker-compose.yml 编排内容' }))
            return null
        }
        const finalEnvVars: Record<string, string> = {}
        for (const [k, v] of Object.entries(envVars)) {
            if (v !== undefined && v !== '') {
                finalEnvVars[k] = v
            }
        }
        return {
            id: currentRecordId || '',
            serverId,
            projectName: cleanName,
            yamlContent: yamlContent.trim(),
            envVars: finalEnvVars,
            createdAt: '',
            updatedAt: '',
        }
    }

    const handleSaveDraft = async () => {
        const record = buildRecord()
        if (!record) return
        setSavingDraft(true)
        try {
            const saved = await API.dockerSaveComposeRecord(record)
            if (saved?.id) {
                setCurrentRecordId(saved.id)
            }
            toast.success(
                t('compose.saveDraftSuccess', {
                    defaultValue: 'Compose 草稿 [{{name}}] 已保存',
                    name: record.projectName,
                })
            )
            onSaved()
        } catch (err: any) {
            toast.error(
                t('compose.saveDraftFail', {
                    defaultValue: '保存草稿失败: {{error}}',
                    error: err?.message || String(err),
                })
            )
        } finally {
            setSavingDraft(false)
        }
    }

    const handleUpAndUpdate = async () => {
        const record = buildRecord()
        if (!record) return

        setUpdating(true)
        setDeployProgress(
            t('compose.upLoading', { defaultValue: '正在执行 Compose 智能更新部署 (docker compose up)...' })
        )
        const hideLoading = toast.loading(
            t('compose.upLoading', { defaultValue: '正在执行 Compose 智能更新部署 (docker compose up)...' }),
            0
        )
        let warnings: string[] = []
        const offProgress = subscribe('docker:compose-progress', (ev: {
            serverId?: string
            projectName?: string
            stage?: string
            message?: string
            warnings?: string[]
        }) => {
            if (!ev || ev.serverId !== serverId || ev.projectName !== record.projectName) return
            if (ev.message) {
                setDeployProgress(ev.message)
            }
            if (Array.isArray(ev.warnings) && ev.warnings.length > 0) {
                warnings = ev.warnings
            }
        })
        try {
            await API.dockerUpComposeStack(serverId, record, forcePull, recreate, removeOrphans)
            hideLoading()
            toast.success(
                t('compose.upSuccess', {
                    defaultValue: 'Compose 项目 [{{name}}] 实例已成功启动',
                    name: record.projectName,
                })
            )
            if (warnings.length > 0) {
                toast.warning(warnings.join('；'), 6000)
            }
            onClose()
            onSaved()
        } catch (err: any) {
            hideLoading()
            setDeployErrorModal({
                open: true,
                error: err.message || String(err),
            })
        } finally {
            offProgress()
            setDeployProgress('')
            setUpdating(false)
        }
    }

    const busy = updating || savingDraft || aiGenerating

    return (
        <>
        <Drawer
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                    <Layers size={17} color="var(--accent)" style={{ flexShrink: 0 }} />
                    <span style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--text)' }}>
                        {currentRecordId
                            ? t('compose.editTitle', { defaultValue: '编辑 Compose 配置' })
                            : t('compose.newTitle', { defaultValue: '新建 Docker Compose 项目' })}
                    </span>
                    {currentRecordId && projectName && (
                        <Tag
                            tone="blue"
                            style={{
                                margin: 0,
                                maxWidth: 180,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                verticalAlign: 'middle',
                                fontSize: 12,
                                lineHeight: '20px',
                            }}
                            title={projectName}
                        >
                            {projectName}
                        </Tag>
                    )}
                </div>
            }
            open={open}
            onOpenChange={(v) => {
                if (!v && !busy) onClose()
            }}
            size={780}
            headerExtra={
                <Inline gap={8}>
                    <Button onClick={onClose} disabled={busy}>
                        {t('common:cancel', { defaultValue: '取消' })}
                    </Button>
                    <Button
                        icon={<Save size={13} />}
                        loading={savingDraft}
                        disabled={updating || aiGenerating}
                        onClick={() => void handleSaveDraft()}
                    >
                        {t('compose.saveDraftBtn', { defaultValue: '仅保存草稿' })}
                    </Button>
                    <Button
                        variant="primary"
                        icon={<Check size={13} />}
                        loading={updating}
                        disabled={savingDraft || aiGenerating}
                        onClick={() => void handleUpAndUpdate()}
                    >
                        {t('compose.saveDeployBtn', { defaultValue: '保存并部署' })}
                    </Button>
                </Inline>
            }
        >
            <Stack gap={16} style={{ width: '100%' }}>
                <div>
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: 6,
                        }}
                    >
                        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                            {t('compose.projectNameLabel', { defaultValue: '项目名称' })}
                            <span style={{ color: 'var(--danger)' }}>*</span>
                        </span>
                        {currentRecordId && (
                            <Tooltip
                                content={t('compose.uuidTooltip', {
                                    defaultValue: '完整 UUID: {{id}}（点击复制）',
                                    id: currentRecordId,
                                })}
                            >
                                <span
                                    onClick={() => onCopyUuid(currentRecordId)}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                        fontSize: 11,
                                        fontFamily: 'var(--font-mono)',
                                        color: 'var(--text-dim)',
                                        background: 'var(--bg-2)',
                                        padding: '2px 8px',
                                        borderRadius: 4,
                                        border: '1px solid var(--border)',
                                        cursor: 'pointer',
                                        userSelect: 'none',
                                        transition: 'all 0.15s ease',
                                    }}
                                >
                                    <span style={{ color: 'var(--text-faint)' }}>UUID:</span>
                                    <span style={{ color: 'var(--accent)', fontWeight: 500 }}>
                                        {currentRecordId.slice(0, 8)}...{currentRecordId.slice(-4)}
                                    </span>
                                    {copiedId === currentRecordId ? (
                                        <Check size={11} color="var(--ok)" />
                                    ) : (
                                        <Copy size={11} />
                                    )}
                                </span>
                            </Tooltip>
                        )}
                    </div>
                    <Input
                        placeholder={t('compose.projectNamePlaceholder', {
                            defaultValue: '例如: my-web-app (仅限小写英文、数字与横杠)',
                        })}
                        value={projectName}
                        onChange={(e) => setProjectName(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ''))}
                    />
                </div>

                <div>
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: 6,
                        }}
                    >
                        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text)' }}>
                            {t('compose.composeContentLabel', { defaultValue: '编排内容' })}{' '}
                            <span style={{ color: 'var(--danger)' }}>*</span>
                        </span>
                        <Inline gap={8}>
                            {preAiSnapshot && !aiGenerating && (
                                <Button size="sm" icon={<Undo2 size={12} />} onClick={handleUndoAi}>
                                    {t('compose.aiUndoBtn', { defaultValue: '回退生成前内容' })}
                                </Button>
                            )}
                            <Button
                                size="sm"
                                variant={aiPanelOpen ? 'primary' : 'secondary'}
                                icon={<Sparkles size={12} />}
                                disabled={updating || savingDraft || aiGenerating}
                                onClick={() => setAiPanelOpen((v) => !v)}
                            >
                                {t('compose.aiGenerateBtn', { defaultValue: 'AI 生成 Compose' })}
                            </Button>
                            <Button
                                size="sm"
                                icon={<RotateCcw size={12} />}
                                disabled={aiGenerating}
                                onClick={() => setYamlContent('')}
                            >
                                {t('compose.clearBtn', { defaultValue: '清空' })}
                            </Button>
                            <Button
                                size="sm"
                                icon={<Copy size={12} />}
                                onClick={async () => {
                                    if (!yamlContent) {
                                        toast.info(t('compose.noYamlToCopy', { defaultValue: '当前没有可复制的编排内容' }))
                                        return
                                    }
                                    if (await copyText(yamlContent)) {
                                        toast.success(t('compose.copiedYaml', { defaultValue: '编排内容已复制到剪贴板' }))
                                    }
                                }}
                            >
                                {t('compose.copyBtn', { defaultValue: '复制' })}
                            </Button>
                        </Inline>
                    </div>
                    <ComposeAiPanel
                        open={aiPanelOpen}
                        serverId={serverId}
                        hasCustomYaml={hasCustomYaml}
                        currentYaml={yamlContent}
                        currentProjectName={projectName}
                        onBeginGenerate={handleAiBeginGenerate}
                        onStreamUpdate={handleAiStreamUpdate}
                        onGeneratingChange={setAiGenerating}
                        onClose={() => setAiPanelOpen(false)}
                    />
                    <CodeEditor
                        value={yamlContent}
                        onChange={setYamlContent}
                        lang="yaml"
                        height="420px"
                        bordered
                        placeholder={t('compose.editorPlaceholder', {
                            defaultValue: '在此输入或编辑 docker-compose.yml 内容...',
                        })}
                    />
                </div>

                <ComposeEnvPanel
                    scannedEnvVars={scannedEnvVars}
                    envVars={envVars}
                    setEnvVars={setEnvVars}
                />

                <div
                    style={{
                        display: 'flex',
                        gap: 20,
                        padding: '10px 14px',
                        background: 'var(--bg-2)',
                        borderRadius: 6,
                        border: '1px solid var(--border)',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Switch checked={forcePull} onCheckedChange={setForcePull} size="sm" />
                        <span style={{ fontSize: 12 }}>
                            {t('compose.forcePull', { defaultValue: '强制拉取最新镜像 (Force Pull)' })}
                        </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Switch checked={recreate} onCheckedChange={setRecreate} size="sm" />
                        <span style={{ fontSize: 12 }}>
                            {t('compose.forceRecreate', { defaultValue: '强制全量重建容器 (Force Recreate)' })}
                        </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Switch checked={removeOrphans} onCheckedChange={setRemoveOrphans} size="sm" />
                        <span style={{ fontSize: 12 }}>
                            {t('compose.removeOrphans', { defaultValue: '清理已移除服务的孤儿容器 (Remove Orphans)' })}
                        </span>
                    </div>
                </div>
                {updating && deployProgress && (
                    <div
                        style={{
                            padding: '8px 12px',
                            borderRadius: 6,
                            background: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            fontSize: 12,
                            border: '1px solid color-mix(in srgb, var(--accent) 35%, transparent)',
                        }}
                    >
                        {deployProgress}
                    </div>
                )}
            </Stack>
        </Drawer>

        <Modal
            title={t('compose.deployFailTitle', { defaultValue: 'Compose 部署失败 (配置未落盘)' })}
            open={deployErrorModal.open}
            onOpenChange={(v) => {
                if (!v) setDeployErrorModal((prev) => ({ ...prev, open: false }))
            }}
            footer={
                <Button variant="primary" onClick={() => setDeployErrorModal((prev) => ({ ...prev, open: false }))}>
                    {t('common:confirm', { defaultValue: '确认' })}
                </Button>
            }
            width={600}
            centered
        >
            <div style={{ marginTop: 8 }}>
                <div style={{ marginBottom: 8, color: 'var(--text-dim)', fontSize: 13 }}>
                    {t('compose.deployFailDesc', {
                        defaultValue:
                            '容器未能成功启动，已自动清理本次创建的中间资源。本地 YAML 未保存或覆盖，请排查以下错误后重试：',
                    })}
                </div>
                <div
                    style={{
                        maxHeight: 320,
                        overflow: 'auto',
                        whiteSpace: 'pre-wrap',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        background: 'var(--bg-2)',
                        padding: '8px 12px',
                        borderRadius: 4,
                        border: '1px solid var(--border)',
                        color: 'var(--danger)',
                    }}
                >
                    {deployErrorModal.error}
                </div>
            </div>
        </Modal>
        </>
    )
}
