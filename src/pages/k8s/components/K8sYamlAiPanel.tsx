import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Radio, Select, Space, Tag, Tooltip, App } from 'antd'
import { RefreshCw, Sparkles, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type {
    K8sConfigMapInfo,
    K8sNamespaceInfo,
    K8sPVCInfo,
    K8sSecretInfo,
} from '@/types'

interface Props {
    open: boolean
    serverId: string
    initialNamespace: string
    hasCustomYaml: boolean
    currentYaml: string
    currentName: string
    onBeginGenerate: () => { canAutoRename: boolean }
    onStreamUpdate: (yaml: string, stackName?: string, canAutoRename?: boolean) => void
    onGeneratingChange?: (generating: boolean) => void
    onClose: () => void
}

interface StreamPayload {
    requestId?: string
    stackName?: string | null
    yaml?: string
    done?: boolean
}

const RESOURCE_KIND_OPTIONS = [
    { label: 'Deployment', value: 'Deployment', apiVersion: 'apps/v1', category: 'Workload' },
    { label: 'StatefulSet', value: 'StatefulSet', apiVersion: 'apps/v1', category: 'Workload' },
    { label: 'DaemonSet', value: 'DaemonSet', apiVersion: 'apps/v1', category: 'Workload' },
    { label: 'Job', value: 'Job', apiVersion: 'batch/v1', category: 'Workload' },
    { label: 'CronJob', value: 'CronJob', apiVersion: 'batch/v1', category: 'Workload' },
    { label: 'Pod', value: 'Pod', apiVersion: 'v1', category: 'Workload' },
    { label: 'Service', value: 'Service', apiVersion: 'v1', category: 'Network' },
    { label: 'Ingress', value: 'Ingress', apiVersion: 'networking.k8s.io/v1', category: 'Network' },
    { label: 'NetworkPolicy', value: 'NetworkPolicy', apiVersion: 'networking.k8s.io/v1', category: 'Network' },
    { label: 'ConfigMap', value: 'ConfigMap', apiVersion: 'v1', category: 'Config' },
    { label: 'Secret', value: 'Secret', apiVersion: 'v1', category: 'Config' },
    { label: 'PersistentVolumeClaim', value: 'PersistentVolumeClaim', apiVersion: 'v1', category: 'Storage' },
    { label: 'HorizontalPodAutoscaler', value: 'HorizontalPodAutoscaler', apiVersion: 'autoscaling/v2', category: 'Scaling' },
    { label: 'ServiceAccount', value: 'ServiceAccount', apiVersion: 'v1', category: 'RBAC' },
    { label: 'Role', value: 'Role', apiVersion: 'rbac.authorization.k8s.io/v1', category: 'RBAC' },
    { label: 'RoleBinding', value: 'RoleBinding', apiVersion: 'rbac.authorization.k8s.io/v1', category: 'RBAC' },
]

export default function K8sYamlAiPanel({
    open,
    serverId,
    initialNamespace,
    hasCustomYaml,
    currentYaml,
    currentName,
    onBeginGenerate,
    onStreamUpdate,
    onGeneratingChange,
    onClose,
}: Props) {
    const { t } = useTranslation(['k8s', 'common'])
    const { message } = App.useApp()

    const defaultNs = initialNamespace && initialNamespace !== '_all' ? initialNamespace : 'default'
    const [targetNs, setTargetNs] = useState<string>(defaultNs)
    const [namespaces, setNamespaces] = useState<K8sNamespaceInfo[]>([])
    const [configMaps, setConfigMaps] = useState<K8sConfigMapInfo[]>([])
    const [secrets, setSecrets] = useState<K8sSecretInfo[]>([])
    const [pvcs, setPvcs] = useState<K8sPVCInfo[]>([])
    const [loadingResources, setLoadingResources] = useState(false)

    const [selectedKinds, setSelectedKinds] = useState<string[]>([])
    const [selectedConfigMaps, setSelectedConfigMaps] = useState<string[]>([])
    const [selectedSecrets, setSelectedSecrets] = useState<string[]>([])
    const [selectedPvcs, setSelectedPvcs] = useState<string[]>([])
    const [prompt, setPrompt] = useState('')
    const [mode, setMode] = useState<'create' | 'modify'>(hasCustomYaml ? 'modify' : 'create')
    const [generating, setGenerating] = useState(false)

    const activeReqIdRef = useRef<string | null>(null)
    const canAutoRenameRef = useRef(false)

    useEffect(() => {
        onGeneratingChange?.(generating)
    }, [generating, onGeneratingChange])

    useEffect(() => {
        if (open) {
            setMode(hasCustomYaml ? 'modify' : 'create')
            setTargetNs(defaultNs)
        }
    }, [open, hasCustomYaml, defaultNs])

    const loadNamespacesAndResources = async (nsToLoad: string) => {
        if (!serverId) return
        setLoadingResources(true)
        try {
            const [nsList, cms, secs, pvcList] = await Promise.all([
                API.k8sListNamespaces(serverId).catch(() => [] as K8sNamespaceInfo[]),
                API.k8sListConfigMaps(serverId, nsToLoad).catch(() => [] as K8sConfigMapInfo[]),
                API.k8sListSecrets(serverId, nsToLoad).catch(() => [] as K8sSecretInfo[]),
                API.k8sListPVCs(serverId, nsToLoad).catch(() => [] as K8sPVCInfo[]),
            ])
            setNamespaces(nsList)
            setConfigMaps(cms)
            setSecrets(secs)
            setPvcs(pvcList)
        } finally {
            setLoadingResources(false)
        }
    }

    useEffect(() => {
        if (open && serverId) {
            void loadNamespacesAndResources(targetNs)
        }
    }, [open, serverId, targetNs])

    // Subscribe to backend K8s YAML AI streaming updates
    useEffect(() => {
        let disposed = false
        let unlisten: (() => void) | undefined
        import('@tauri-apps/api/event').then(({ listen }) => {
            listen<StreamPayload>('k8s:ai-yaml-stream', (event) => {
                const payload = event.payload
                if (!payload || !activeReqIdRef.current) return
                if (payload.requestId !== activeReqIdRef.current) return
                if (typeof payload.yaml === 'string') {
                    onStreamUpdate(
                        payload.yaml,
                        payload.stackName || undefined,
                        canAutoRenameRef.current
                    )
                }
            }).then((u) => {
                if (disposed) {
                    u()
                } else {
                    unlisten = u
                }
            })
        })
        return () => {
            disposed = true
            unlisten?.()
        }
    }, [onStreamUpdate])

    // Cancel active generation when panel closes or unmounts
    useEffect(() => {
        if (!open && activeReqIdRef.current) {
            const rid = activeReqIdRef.current
            activeReqIdRef.current = null
            void API.k8sAiCancelYaml(rid).catch(() => {})
            setGenerating(false)
        }
    }, [open])

    useEffect(() => {
        return () => {
            if (activeReqIdRef.current) {
                const rid = activeReqIdRef.current
                activeReqIdRef.current = null
                void API.k8sAiCancelYaml(rid).catch(() => {})
            }
        }
    }, [])

    const namespaceOptions = useMemo(() => {
        const names = new Set(namespaces.map((n) => n.name).filter(Boolean))
        names.add(targetNs || 'default')
        return Array.from(names)
            .sort()
            .map((name) => ({ label: name, value: name }))
    }, [namespaces, targetNs])

    const configMapOptions = useMemo(() => {
        return configMaps
            .filter((cm) => cm.name && cm.name !== 'kube-root-ca.crt')
            .map((cm) => ({
                label: cm.name,
                value: cm.name,
                dataCount: cm.dataCount,
            }))
    }, [configMaps])

    const secretOptions = useMemo(() => {
        return secrets
            .filter((sec) => sec.name && sec.type !== 'kubernetes.io/service-account-token')
            .map((sec) => ({
                label: sec.name,
                value: sec.name,
                secretType: sec.type,
                dataCount: sec.dataCount,
            }))
    }, [secrets])

    const pvcOptions = useMemo(() => {
        return pvcs
            .filter((p) => p.name)
            .map((p) => ({
                label: p.name,
                value: p.name,
                capacity: p.capacity,
                status: p.status,
            }))
    }, [pvcs])

    if (!open) return null

    const handleStop = async () => {
        const rid = activeReqIdRef.current
        if (!rid) return
        activeReqIdRef.current = null
        setGenerating(false)
        try {
            await API.k8sAiCancelYaml(rid)
        } catch {
            // ignore
        }
        message.info(t('k8s:yaml.aiGenerateCancelled', { defaultValue: '已停止 AI 生成' }))
    }

    const handleGenerate = async () => {
        if (generating) return
        const hasRes =
            selectedKinds.length > 0 ||
            selectedConfigMaps.length > 0 ||
            selectedSecrets.length > 0 ||
            selectedPvcs.length > 0
        if (!prompt.trim() && !(mode === 'modify' && hasRes)) {
            message.warning(
                t('k8s:yaml.aiNeedPrompt', {
                    defaultValue: '请先填写编排需求描述（或在修改模式下选择要接入的资源）',
                })
            )
            return
        }

        const { canAutoRename } = onBeginGenerate()
        canAutoRenameRef.current = mode === 'create' && canAutoRename

        const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        activeReqIdRef.current = reqId
        setGenerating(true)

        try {
            const result = await API.k8sAiGenerateYaml({
                requestId: reqId,
                serverId,
                namespace: targetNs || 'default',
                prompt: prompt.trim(),
                selectedKinds,
                selectedConfigMaps,
                selectedSecrets,
                selectedPvcs,
                mode,
                currentYaml,
                currentName,
            })
            if (activeReqIdRef.current === reqId) {
                onStreamUpdate(
                    result.yamlContent,
                    result.stackName || undefined,
                    canAutoRenameRef.current
                )
                message.success(
                    t('k8s:yaml.aiGenerateSuccess', {
                        defaultValue: 'AI Kubernetes YAML 生成完成',
                    })
                )
            }
        } catch (err: any) {
            const msg = err?.message || String(err)
            if (activeReqIdRef.current === reqId && !msg.includes('停止') && !msg.includes('取消')) {
                message.error(
                    t('k8s:yaml.aiGenerateFail', {
                        defaultValue: 'AI 生成 YAML 失败: {{error}}',
                        error: msg,
                    }),
                    5
                )
            }
        } finally {
            if (activeReqIdRef.current === reqId) {
                activeReqIdRef.current = null
            }
            setGenerating(false)
        }
    }

    return (
        <div
            style={{
                marginBottom: 10,
                padding: '12px 14px',
                background: 'var(--bg-2)',
                border: '1px solid var(--accent-soft, var(--border))',
                borderRadius: 8,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
            }}
        >
            {/* Header */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={14} color="var(--accent)" />
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                        {t('k8s:yaml.aiPanelTitle', { defaultValue: 'AI 自动编排生成' })}
                    </span>
                </div>

                <Space size={8} align="center">
                    {hasCustomYaml && (
                        <Radio.Group
                            size="small"
                            value={mode}
                            onChange={(e) => setMode(e.target.value)}
                            disabled={generating}
                            optionType="button"
                            buttonStyle="solid"
                            options={[
                                {
                                    label: t('k8s:yaml.aiModeModify', {
                                        defaultValue: '基于当前修改',
                                    }),
                                    value: 'modify',
                                },
                                {
                                    label: t('k8s:yaml.aiModeCreate', {
                                        defaultValue: '全新生成',
                                    }),
                                    value: 'create',
                                },
                            ]}
                        />
                    )}
                    <Tooltip
                        title={t('k8s:yaml.aiRefreshResourcesTip', {
                            defaultValue: '刷新 Namespace 与集群资源列表',
                        })}
                    >
                        <Button
                            size="small"
                            type="text"
                            icon={
                                <RefreshCw
                                    size={12}
                                    className={loadingResources ? 'animate-spin' : ''}
                                />
                            }
                            disabled={generating}
                            onClick={() => void loadNamespacesAndResources(targetNs)}
                        />
                    </Tooltip>
                    <Tooltip title={t('k8s:yaml.aiCloseBtn', { defaultValue: '收起' })}>
                        <Button
                            size="small"
                            type="text"
                            icon={<X size={13} />}
                            disabled={generating}
                            onClick={onClose}
                        />
                    </Tooltip>
                </Space>
            </div>

            {/* Row 1: Target Namespace + Resource Kinds */}
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: '200px 1fr',
                    gap: 10,
                }}
            >
                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiNamespaceLabel', { defaultValue: '目标 Namespace' })}
                    </div>
                    <Select
                        size="small"
                        style={{ width: '100%' }}
                        loading={loadingResources}
                        disabled={generating}
                        showSearch
                        value={targetNs}
                        onChange={(ns) => {
                            setTargetNs(ns)
                            setSelectedConfigMaps([])
                            setSelectedSecrets([])
                            setSelectedPvcs([])
                        }}
                        options={namespaceOptions}
                    />
                </div>

                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiResourceKindsLabel', {
                            defaultValue: '目标资源类型（可选）',
                        })}
                    </div>
                    <Select
                        mode="multiple"
                        size="small"
                        style={{ width: '100%' }}
                        disabled={generating}
                        showSearch
                        allowClear
                        maxTagCount="responsive"
                        placeholder={t('k8s:yaml.aiResourceKindsPlaceholder', {
                            defaultValue:
                                '选择要生成的 K8s 资源类型，如 Deployment、Service、Ingress（留空则由 AI 自动推断）',
                        })}
                        value={selectedKinds}
                        onChange={setSelectedKinds}
                        options={RESOURCE_KIND_OPTIONS}
                        optionFilterProp="label"
                        optionRender={(opt) => (
                            <div
                                style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                }}
                            >
                                <span style={{ fontSize: 12 }}>{opt.data.label}</span>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                    <Tag style={{ margin: 0, fontSize: 10 }}>
                                        {opt.data.category}
                                    </Tag>
                                    <span
                                        style={{
                                            fontSize: 10.5,
                                            color: 'var(--text-dim)',
                                            fontFamily: 'var(--font-mono)',
                                        }}
                                    >
                                        {opt.data.apiVersion}
                                    </span>
                                </span>
                            </div>
                        )}
                    />
                </div>
            </div>

            {/* Row 2: Existing ConfigMaps + Secrets + PVCs */}
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr 1fr',
                    gap: 10,
                }}
            >
                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiConfigMapsLabel', {
                            defaultValue: '已有 ConfigMap（可选）',
                        })}
                    </div>
                    <Select
                        mode="multiple"
                        size="small"
                        style={{ width: '100%' }}
                        loading={loadingResources}
                        disabled={generating}
                        showSearch
                        allowClear
                        maxTagCount="responsive"
                        placeholder={t('k8s:yaml.aiConfigMapsPlaceholder', {
                            defaultValue: '选择要注入或挂载的 ConfigMap',
                        })}
                        value={selectedConfigMaps}
                        onChange={setSelectedConfigMaps}
                        options={configMapOptions}
                        optionFilterProp="label"
                        optionRender={(opt) => (
                            <div
                                style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                }}
                            >
                                <span style={{ fontSize: 12 }}>{opt.data.label}</span>
                                <Tag style={{ margin: 0, fontSize: 10 }}>
                                    {opt.data.dataCount} keys
                                </Tag>
                            </div>
                        )}
                    />
                </div>

                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiSecretsLabel', {
                            defaultValue: '已有 Secret（可选）',
                        })}
                    </div>
                    <Select
                        mode="multiple"
                        size="small"
                        style={{ width: '100%' }}
                        loading={loadingResources}
                        disabled={generating}
                        showSearch
                        allowClear
                        maxTagCount="responsive"
                        placeholder={t('k8s:yaml.aiSecretsPlaceholder', {
                            defaultValue: '选择要引用的 Secret（仅读取键名）',
                        })}
                        value={selectedSecrets}
                        onChange={setSelectedSecrets}
                        options={secretOptions}
                        optionFilterProp="label"
                        optionRender={(opt) => (
                            <div
                                style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                }}
                            >
                                <span style={{ fontSize: 12 }}>{opt.data.label}</span>
                                <Tag style={{ margin: 0, fontSize: 10 }}>
                                    {opt.data.secretType || 'Opaque'} · {opt.data.dataCount}
                                </Tag>
                            </div>
                        )}
                    />
                </div>

                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiPvcsLabel', {
                            defaultValue: '已有 PVC（可选）',
                        })}
                    </div>
                    <Select
                        mode="multiple"
                        size="small"
                        style={{ width: '100%' }}
                        loading={loadingResources}
                        disabled={generating}
                        showSearch
                        allowClear
                        maxTagCount="responsive"
                        placeholder={t('k8s:yaml.aiPvcsPlaceholder', {
                            defaultValue: '选择要挂载的 PersistentVolumeClaim',
                        })}
                        value={selectedPvcs}
                        onChange={setSelectedPvcs}
                        options={pvcOptions}
                        optionFilterProp="label"
                        optionRender={(opt) => (
                            <div
                                style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 8,
                                }}
                            >
                                <span style={{ fontSize: 12 }}>{opt.data.label}</span>
                                <Tag style={{ margin: 0, fontSize: 10 }}>
                                    {opt.data.capacity || opt.data.status}
                                </Tag>
                            </div>
                        )}
                    />
                </div>
            </div>

            {/* Requirement Description */}
            <div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                    {t('k8s:yaml.aiPromptLabel', { defaultValue: '需求描述' })}
                </div>
                <Input.TextArea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    disabled={generating}
                    placeholder={
                        mode === 'modify'
                            ? t('k8s:yaml.aiPromptPlaceholderModify', {
                                  defaultValue:
                                      '例如：为当前工作负载补充资源限制、就绪探针及对应 Service，或接入上方新选的资源...',
                              })
                            : t('k8s:yaml.aiPromptPlaceholderCreate', {
                                  defaultValue:
                                      '例如：使用 nginx:1.27 部署 2 副本 Web 服务，开启 /health 探针、配置 ClusterIP Service 与 Ingress，挂载所选配置和存储卷...',
                              })
                    }
                    onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault()
                            void handleGenerate()
                        }
                    }}
                />
            </div>

            {/* Footer Action Bar */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                }}
            >
                <span style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                    {generating
                        ? t('k8s:yaml.aiStreamingHint', {
                              defaultValue:
                                  '正在实时生成并写入下方编辑器（已自动避让已占用 NodePort）...',
                          })
                        : 'Ctrl + Enter'}
                </span>

                <Space size={8}>
                    {generating ? (
                        <Button
                            size="small"
                            danger
                            icon={<Square size={12} />}
                            onClick={() => void handleStop()}
                        >
                            {t('k8s:yaml.aiStopAction', { defaultValue: '停止生成' })}
                        </Button>
                    ) : (
                        <Button
                            size="small"
                            type="primary"
                            icon={<Sparkles size={12} />}
                            onClick={() => void handleGenerate()}
                        >
                            {t('k8s:yaml.aiGenerateAction', { defaultValue: '开始生成' })}
                        </Button>
                    )}
                </Space>
            </div>
        </div>
    )
}
