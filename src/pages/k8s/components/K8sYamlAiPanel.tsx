import { useCallback, useEffect, useMemo, useState } from 'react'
import { Select, Tag, App } from 'antd'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type {
    K8sConfigMapInfo,
    K8sNamespaceInfo,
    K8sPVCInfo,
    K8sSecretInfo,
} from '@/types'
import { useAiYamlStream } from '../../docker/components/ai/useAiYamlStream'
import AiOrchestrationPanelShell from '../../docker/components/ai/AiOrchestrationPanelShell'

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

    const handleBeginGenerate = useCallback(() => {
        return onBeginGenerate().canAutoRename
    }, [onBeginGenerate])

    const {
        mode,
        setMode,
        generating,
        startGeneration,
        stopGeneration,
    } = useAiYamlStream({
        open,
        hasCustomYaml,
        streamEvent: 'k8s:ai-yaml-stream',
        extractName: (p) => (typeof p.stackName === 'string' && p.stackName ? p.stackName : undefined),
        cancelRequest: (rid) => API.k8sAiCancelYaml(rid),
        onBeginGenerate: handleBeginGenerate,
        onStreamUpdate,
        onGeneratingChange,
    })

    useEffect(() => {
        if (open) {
            setTargetNs(defaultNs)
        }
    }, [open, defaultNs])

    const loadNamespacesAndResources = async (nsToLoad: string) => {
        if (!serverId) return
        setLoadingResources(true)
        try {
            const [nsRes, cmsRes, secsRes, pvcsRes] = await Promise.allSettled([
                API.k8sListNamespaces(serverId),
                API.k8sListConfigMaps(serverId, nsToLoad),
                API.k8sListSecrets(serverId, nsToLoad),
                API.k8sListPVCs(serverId, nsToLoad),
            ])
            const failures: string[] = []
            if (nsRes.status === 'fulfilled') setNamespaces(nsRes.value)
            else failures.push('Namespaces')
            if (cmsRes.status === 'fulfilled') setConfigMaps(cmsRes.value)
            else failures.push('ConfigMaps')
            if (secsRes.status === 'fulfilled') setSecrets(secsRes.value)
            else failures.push('Secrets')
            if (pvcsRes.status === 'fulfilled') setPvcs(pvcsRes.value)
            else failures.push('PVCs')

            if (failures.length > 0) {
                message.warning(
                    t('k8s:yaml.aiLoadResourcesPartialFail', {
                        defaultValue: '部分集群资源加载失败: {{items}}',
                        items: failures.join('、'),
                    })
                )
            }
        } finally {
            setLoadingResources(false)
        }
    }

    useEffect(() => {
        if (open && serverId) {
            void loadNamespacesAndResources(targetNs)
        }
    }, [open, serverId, targetNs])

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

    const handleStop = () => {
        void stopGeneration(() => {
            message.info(t('k8s:yaml.aiGenerateCancelled', { defaultValue: '已停止 AI 生成' }))
        })
    }

    const handleGenerate = () => {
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

        void startGeneration(
            async (reqId, curMode) => {
                const result = await API.k8sAiGenerateYaml({
                    requestId: reqId,
                    serverId,
                    namespace: targetNs || 'default',
                    prompt: prompt.trim(),
                    selectedKinds,
                    selectedConfigMaps,
                    selectedSecrets,
                    selectedPvcs,
                    mode: curMode,
                    currentYaml,
                    currentName,
                })
                return {
                    yamlContent: result.yamlContent,
                    name: result.stackName || undefined,
                }
            },
            () => {
                message.success(
                    t('k8s:yaml.aiGenerateSuccess', {
                        defaultValue: 'AI Kubernetes YAML 生成完成',
                    })
                )
            },
            (msg) => {
                message.error(
                    t('k8s:yaml.aiGenerateFail', {
                        defaultValue: 'AI 生成 YAML 失败: {{error}}',
                        error: msg,
                    }),
                    5
                )
            }
        )
    }

    return (
        <AiOrchestrationPanelShell
            title={t('k8s:yaml.aiPanelTitle', { defaultValue: 'AI 自动编排生成' })}
            hasCustomYaml={hasCustomYaml}
            mode={mode}
            onModeChange={setMode}
            modeModifyLabel={t('k8s:yaml.aiModeModify', { defaultValue: '基于当前修改' })}
            modeCreateLabel={t('k8s:yaml.aiModeCreate', { defaultValue: '全新生成' })}
            generating={generating}
            loadingResources={loadingResources}
            refreshResourcesTip={t('k8s:yaml.aiRefreshResourcesTip', {
                defaultValue: '刷新 Namespace 与集群资源列表',
            })}
            onRefreshResources={() => void loadNamespacesAndResources(targetNs)}
            closeBtnTip={t('k8s:yaml.aiCloseBtn', { defaultValue: '收起' })}
            onClose={onClose}
            promptLabel={t('k8s:yaml.aiPromptLabel', { defaultValue: '需求描述' })}
            prompt={prompt}
            onPromptChange={setPrompt}
            promptPlaceholder={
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
            streamingHint={t('k8s:yaml.aiStreamingHint', {
                defaultValue:
                    '正在实时生成并写入下方编辑器（已自动避让已占用 NodePort）...',
            })}
            stopActionLabel={t('k8s:yaml.aiStopAction', { defaultValue: '停止生成' })}
            generateActionLabel={t('k8s:yaml.aiGenerateAction', { defaultValue: '开始生成' })}
            onStop={handleStop}
            onGenerate={handleGenerate}
        >
            {/* Row 1: Target Namespace + Resource Kinds */}
            <div style={{ display: 'grid', gridTemplateColumns: '200px 1fr', gap: 10 }}>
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
                        {t('k8s:yaml.aiResourceKindsLabel', { defaultValue: '目标资源类型（可选）' })}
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
                                    <Tag style={{ margin: 0, fontSize: 10 }}>{opt.data.category}</Tag>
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
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiConfigMapsLabel', { defaultValue: '已有 ConfigMap（可选）' })}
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
                                <Tag style={{ margin: 0, fontSize: 10 }}>{opt.data.dataCount} keys</Tag>
                            </div>
                        )}
                    />
                </div>

                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('k8s:yaml.aiSecretsLabel', { defaultValue: '已有 Secret（可选）' })}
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
                        {t('k8s:yaml.aiPvcsLabel', { defaultValue: '已有 PVC（可选）' })}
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
        </AiOrchestrationPanelShell>
    )
}
