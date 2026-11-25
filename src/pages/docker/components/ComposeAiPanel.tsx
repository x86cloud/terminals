import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Radio, Select, Space, Tag, Tooltip, App } from 'antd'
import { RefreshCw, Sparkles, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type {
    DockerImageInfo,
    DockerNetworkInfo,
    DockerVolumeInfo,
} from '@/types'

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

interface StreamPayload {
    requestId?: string
    projectName?: string | null
    yaml?: string
    done?: boolean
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
        }
    }, [open, hasCustomYaml])

    const loadResources = async () => {
        if (!serverId) return
        setLoadingResources(true)
        try {
            const [imgs, nets, vols] = await Promise.all([
                API.dockerListImages(serverId).catch(() => [] as DockerImageInfo[]),
                API.dockerListNetworks(serverId).catch(() => [] as DockerNetworkInfo[]),
                API.dockerListVolumes(serverId).catch(() => [] as DockerVolumeInfo[]),
            ])
            setImages(imgs)
            setNetworks(nets)
            setVolumes(vols)
        } finally {
            setLoadingResources(false)
        }
    }

    useEffect(() => {
        if (open && serverId) {
            void loadResources()
        }
    }, [open, serverId])

    // Subscribe to backend Compose AI streaming updates
    useEffect(() => {
        let disposed = false
        let unlisten: (() => void) | undefined
        import('@tauri-apps/api/event').then(({ listen }) => {
            listen<StreamPayload>('docker:ai-compose-stream', (event) => {
                const payload = event.payload
                if (!payload || !activeReqIdRef.current) return
                if (payload.requestId !== activeReqIdRef.current) return
                if (typeof payload.yaml === 'string') {
                    onStreamUpdate(
                        payload.yaml,
                        payload.projectName || undefined,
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

    // Cancel any active generation if panel/drawer closes or unmounts
    useEffect(() => {
        if (!open && activeReqIdRef.current) {
            const rid = activeReqIdRef.current
            activeReqIdRef.current = null
            void API.dockerAiCancelCompose(rid).catch(() => {})
            setGenerating(false)
        }
    }, [open])

    useEffect(() => {
        return () => {
            if (activeReqIdRef.current) {
                const rid = activeReqIdRef.current
                activeReqIdRef.current = null
                void API.dockerAiCancelCompose(rid).catch(() => {})
            }
        }
    }, [])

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

    const handleStop = async () => {
        const rid = activeReqIdRef.current
        if (!rid) return
        activeReqIdRef.current = null
        setGenerating(false)
        try {
            await API.dockerAiCancelCompose(rid)
        } catch {
            // ignore
        }
        message.info(t('compose.aiGenerateCancelled', { defaultValue: '已停止 AI 生成' }))
    }

    const handleGenerate = async () => {
        if (generating) return
        if (selectedImages.length === 0 && !prompt.trim()) {
            message.warning(
                t('compose.aiNeedInput', {
                    defaultValue: '请先选择至少一个本地镜像或填写需求描述',
                })
            )
            return
        }

        const { canAutoRenameProject } = onBeginGenerate()
        canAutoRenameRef.current = mode === 'create' && canAutoRenameProject

        const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        activeReqIdRef.current = reqId
        setGenerating(true)

        try {
            const result = await API.dockerAiGenerateCompose({
                requestId: reqId,
                serverId,
                prompt: prompt.trim(),
                selectedImages,
                selectedNetworks,
                selectedVolumes,
                mode,
                currentYaml,
                currentProjectName,
            })
            if (activeReqIdRef.current === reqId) {
                onStreamUpdate(
                    result.yamlContent,
                    result.projectName || undefined,
                    canAutoRenameRef.current
                )
                message.success(
                    t('compose.aiGenerateSuccess', {
                        defaultValue: 'AI Compose 编排生成完成',
                    })
                )
            }
        } catch (err: any) {
            const msg = err?.message || String(err)
            if (activeReqIdRef.current === reqId && !msg.includes('停止') && !msg.includes('取消')) {
                message.error(
                    t('compose.aiGenerateFail', {
                        defaultValue: 'AI 生成 Compose 失败: {{error}}',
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
                        {t('compose.aiPanelTitle', { defaultValue: 'AI 自动编排生成' })}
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
                                    label: t('compose.aiModeModify', {
                                        defaultValue: '基于当前修改',
                                    }),
                                    value: 'modify',
                                },
                                {
                                    label: t('compose.aiModeCreate', {
                                        defaultValue: '全新生成',
                                    }),
                                    value: 'create',
                                },
                            ]}
                        />
                    )}
                    <Tooltip
                        title={t('compose.aiRefreshResourcesTip', {
                            defaultValue: '刷新镜像、网络与数据卷列表',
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
                            onClick={() => void loadResources()}
                        />
                    </Tooltip>
                    <Tooltip title={t('compose.aiCloseBtn', { defaultValue: '收起' })}>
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

            {/* Resource Selectors */}
            <div>
                <div
                    style={{
                        fontSize: 12,
                        color: 'var(--text-dim)',
                        marginBottom: 4,
                    }}
                >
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
                    <div
                        style={{
                            fontSize: 12,
                            color: 'var(--text-dim)',
                            marginBottom: 4,
                        }}
                    >
                        {t('compose.aiNetworksLabel', {
                            defaultValue: '已有网络（可选）',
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
                    <div
                        style={{
                            fontSize: 12,
                            color: 'var(--text-dim)',
                            marginBottom: 4,
                        }}
                    >
                        {t('compose.aiVolumesLabel', {
                            defaultValue: '已有数据卷（可选）',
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

            {/* Requirement Description */}
            <div>
                <div
                    style={{
                        fontSize: 12,
                        color: 'var(--text-dim)',
                        marginBottom: 4,
                    }}
                >
                    {t('compose.aiPromptLabel', { defaultValue: '需求描述' })}
                </div>
                <Input.TextArea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    disabled={generating}
                    placeholder={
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
                        ? t('compose.aiStreamingHint', {
                              defaultValue:
                                  '正在实时生成并写入下方编辑器（已自动避让宿主机占用端口）...',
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
                            {t('compose.aiStopAction', { defaultValue: '停止生成' })}
                        </Button>
                    ) : (
                        <Button
                            size="small"
                            type="primary"
                            icon={<Sparkles size={12} />}
                            onClick={() => void handleGenerate()}
                        >
                            {t('compose.aiGenerateAction', { defaultValue: '开始生成' })}
                        </Button>
                    )}
                </Space>
            </div>
        </div>
    )
}
