import { useCallback, useEffect, useMemo, useState } from 'react'
import { Select, Tag, App } from 'antd'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type {
    DockerImageInfo,
    DockerNetworkInfo,
    DockerVolumeInfo,
} from '@/types'
import { useAiYamlStream } from './ai/useAiYamlStream'
import AiOrchestrationPanelShell from './ai/AiOrchestrationPanelShell'

interface Props {
    open: boolean
    serverId: string
    hasCustomYaml: boolean
    currentYaml: string
    currentProjectName: string
    onBeginGenerate: () => { canAutoRenameProject: boolean }
    onStreamUpdate: (yaml: string, projectName?: string, canAutoRename?: boolean) => void
    onGeneratingChange?: (generating: boolean) => void
    onClose: () => void
}

export default function ComposeAiPanel({
    open,
    serverId,
    hasCustomYaml,
    currentYaml,
    currentProjectName,
    onBeginGenerate,
    onStreamUpdate,
    onGeneratingChange,
    onClose,
}: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const { message } = App.useApp()

    const [images, setImages] = useState<DockerImageInfo[]>([])
    const [networks, setNetworks] = useState<DockerNetworkInfo[]>([])
    const [volumes, setVolumes] = useState<DockerVolumeInfo[]>([])
    const [loadingResources, setLoadingResources] = useState(false)

    const [selectedImages, setSelectedImages] = useState<string[]>([])
    const [selectedNetworks, setSelectedNetworks] = useState<string[]>([])
    const [selectedVolumes, setSelectedVolumes] = useState<string[]>([])
    const [prompt, setPrompt] = useState('')

    const handleBeginGenerate = useCallback(() => {
        return onBeginGenerate().canAutoRenameProject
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
        streamEvent: 'docker:ai-compose-stream',
        extractName: (p) => (typeof p.projectName === 'string' && p.projectName ? p.projectName : undefined),
        cancelRequest: (rid) => API.dockerAiCancelCompose(rid),
        onBeginGenerate: handleBeginGenerate,
        onStreamUpdate,
        onGeneratingChange,
    })

    const loadResources = async () => {
        if (!serverId) return
        setLoadingResources(true)
        try {
            const [imgsRes, netsRes, volsRes] = await Promise.allSettled([
                API.dockerListImages(serverId),
                API.dockerListNetworks(serverId),
                API.dockerListVolumes(serverId),
            ])
            const failures: string[] = []
            if (imgsRes.status === 'fulfilled') setImages(imgsRes.value)
            else failures.push(t('tabs.images', '镜像'))
            if (netsRes.status === 'fulfilled') setNetworks(netsRes.value)
            else failures.push(t('tabs.networks', '网络'))
            if (volsRes.status === 'fulfilled') setVolumes(volsRes.value)
            else failures.push(t('tabs.volumes', '数据卷'))

            if (failures.length > 0) {
                message.warning(
                    t('compose.aiLoadResourcesPartialFail', {
                        defaultValue: '部分 Docker 资源加载失败: {{items}}',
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
            void loadResources()
        }
    }, [open, serverId])

    const imageOptions = useMemo(() => {
        const seen = new Set<string>()
        const opts: Array<{ label: string; value: string; sizeStr: string }> = []
        for (const img of images) {
            const tags = img.repoTags?.length
                ? img.repoTags
                : img.repository && img.repository !== '<none>'
                  ? [`${img.repository}:${img.tag || 'latest'}`]
                  : []
            for (const tag of tags) {
                if (!tag || tag === '<none>:<none>' || seen.has(tag)) continue
                seen.add(tag)
                opts.push({
                    label: tag,
                    value: tag,
                    sizeStr: img.sizeStr,
                })
            }
        }
        return opts
    }, [images])

    const networkOptions = useMemo(() => {
        return networks
            .filter((n) => n.name && n.name !== 'none' && n.name !== 'host')
            .map((n) => ({
                label: n.name,
                value: n.name,
                driver: n.driver,
            }))
    }, [networks])

    const volumeOptions = useMemo(() => {
        return volumes
            .filter((v) => v.name)
            .map((v) => ({
                label: v.name,
                value: v.name,
                driver: v.driver,
            }))
    }, [volumes])

    if (!open) return null

    const handleStop = () => {
        void stopGeneration(() => {
            message.info(t('compose.aiGenerateCancelled', { defaultValue: '已停止 AI 生成' }))
        })
    }

    const handleGenerate = () => {
        if (generating) return
        if (selectedImages.length === 0 && !prompt.trim()) {
            message.warning(
                t('compose.aiNeedInput', {
                    defaultValue: '请先选择至少一个本地镜像或填写需求描述',
                })
            )
            return
        }

        void startGeneration(
            async (reqId, curMode) => {
                const result = await API.dockerAiGenerateCompose({
                    requestId: reqId,
                    serverId,
                    prompt: prompt.trim(),
                    selectedImages,
                    selectedNetworks,
                    selectedVolumes,
                    mode: curMode,
                    currentYaml,
                    currentProjectName,
                })
                return {
                    yamlContent: result.yamlContent,
                    name: result.projectName || undefined,
                }
            },
            () => {
                message.success(
                    t('compose.aiGenerateSuccess', {
                        defaultValue: 'AI Compose 编排生成完成',
                    })
                )
            },
            (msg) => {
                message.error(
                    t('compose.aiGenerateFail', {
                        defaultValue: 'AI 生成 Compose 失败: {{error}}',
                        error: msg,
                    }),
                    5
                )
            }
        )
    }

    return (
        <AiOrchestrationPanelShell
            title={t('compose.aiPanelTitle', { defaultValue: 'AI 自动编排生成' })}
            hasCustomYaml={hasCustomYaml}
            mode={mode}
            onModeChange={setMode}
            modeModifyLabel={t('compose.aiModeModify', { defaultValue: '基于当前修改' })}
            modeCreateLabel={t('compose.aiModeCreate', { defaultValue: '全新生成' })}
            generating={generating}
            loadingResources={loadingResources}
            refreshResourcesTip={t('compose.aiRefreshResourcesTip', {
                defaultValue: '刷新镜像、网络与数据卷列表',
            })}
            onRefreshResources={() => void loadResources()}
            closeBtnTip={t('compose.aiCloseBtn', { defaultValue: '收起' })}
            onClose={onClose}
            promptLabel={t('compose.aiPromptLabel', { defaultValue: '需求描述' })}
            prompt={prompt}
            onPromptChange={setPrompt}
            promptPlaceholder={
                mode === 'modify'
                    ? t('compose.aiPromptPlaceholderModify', {
                          defaultValue:
                              '例如：为当前服务补充 Redis 缓存依赖与健康检查，并将端口改为环境变量配置...',
                      })
                    : t('compose.aiPromptPlaceholderCreate', {
                          defaultValue:
                              '例如：部署上述镜像构建 Web 服务，配置健康检查、持久化数据卷并暴露端口，敏感配置用环境变量参数化...',
                      })
            }
            streamingHint={t('compose.aiStreamingHint', {
                defaultValue:
                    '正在实时生成并写入下方编辑器（已自动避让宿主机占用端口）...',
            })}
            stopActionLabel={t('compose.aiStopAction', { defaultValue: '停止生成' })}
            generateActionLabel={t('compose.aiGenerateAction', { defaultValue: '开始生成' })}
            onStop={handleStop}
            onGenerate={handleGenerate}
        >
            {/* Resource Selectors */}
            <div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                    {t('compose.aiImagesLabel', { defaultValue: '本地镜像' })}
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
                    placeholder={t('compose.aiImagesPlaceholder', {
                        defaultValue: '搜索并选择本地镜像（自动提取镜像端口/卷/环境变量）',
                    })}
                    value={selectedImages}
                    onChange={setSelectedImages}
                    options={imageOptions}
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
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                                {opt.data.label}
                            </span>
                            {opt.data.sizeStr && (
                                <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                                    {opt.data.sizeStr}
                                </span>
                            )}
                        </div>
                    )}
                />
            </div>

            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 10,
                }}
            >
                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('compose.aiNetworksLabel', { defaultValue: '已有网络（可选）' })}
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
                        placeholder={t('compose.aiNetworksPlaceholder', {
                            defaultValue: '选择需要接入的 Docker 网络',
                        })}
                        value={selectedNetworks}
                        onChange={setSelectedNetworks}
                        options={networkOptions}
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
                                <Tag style={{ margin: 0, fontSize: 10 }}>{opt.data.driver}</Tag>
                            </div>
                        )}
                    />
                </div>

                <div>
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                        {t('compose.aiVolumesLabel', { defaultValue: '已有数据卷（可选）' })}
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
                        placeholder={t('compose.aiVolumesPlaceholder', {
                            defaultValue: '选择需要挂载的 Docker 数据卷',
                        })}
                        value={selectedVolumes}
                        onChange={setSelectedVolumes}
                        options={volumeOptions}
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
                                <Tag style={{ margin: 0, fontSize: 10 }}>{opt.data.driver}</Tag>
                            </div>
                        )}
                    />
                </div>
            </div>
        </AiOrchestrationPanelShell>
    )
}
