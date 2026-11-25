import { useState, useEffect, useCallback, useMemo } from 'react'
import {
    Play,
    Square,
    RotateCw,
    FileText,
    Search,
    Plus,
    Trash2,
    RefreshCw,
    Copy,
    Layers,
    Edit3,
    Check,
    Terminal,
    RotateCcw,
    Sliders,
    Sparkles,
    Undo2,
} from 'lucide-react'
import {
    Table as AntTable,
    Button as AntButton,
    Input as AntInput,
    Space as AntSpace,
    Tag as AntTag,
    Modal as AntModal,
    Drawer as AntDrawer,
    Popconfirm as AntPopconfirm,
    Radio as AntRadio,
    Switch as AntSwitch,
    App as AntApp,
    Tooltip as AntTooltip,
    Collapse as AntCollapse,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { copyText } from '@/utils'
import CodeEditor from '@/components/CodeEditor'
import type {
    DockerComposeStackInfo,
    DockerComposeServiceInfo,
    DockerComposeRecord,
} from '@/types'
import ContainerTerminalModal, { ContainerExecTarget } from '@/components/common/ContainerTerminalModal'
import ContainerLogsDrawer from './components/ContainerLogsDrawer'
import ComposeAiPanel from './components/ComposeAiPanel'
import s from './DockerClient.module.less'

export interface ParsedEnvVar {
    name: string
    defaultValue: string
    hasDefault: boolean
    occurrences: number
}

// 自动从 Compose YAML 文本中扫描 ${VAR}、${VAR:-default}、${VAR-default}、${VAR:?err} 及 $VAR 占位符
export function scanEnvVarsFromYaml(content: string): ParsedEnvVar[] {
    if (!content) return []
    const map = new Map<string, ParsedEnvVar>()

    // 1. 匹配 ${VAR:-default} 或 ${VAR-default} 或 ${VAR:?err} 或 ${VAR} (忽略转义 $$)
    const bracketRegex = /(?<!\$)\$\{([a-zA-Z_0-9]+)(?::?[-?]([^}]*))?\}/g
    let match: RegExpExecArray | null
    while ((match = bracketRegex.exec(content)) !== null) {
        const name = match[1]
        if (!name || /^\d+$/.test(name)) continue

        const hasDefault = match[2] !== undefined
        const defaultValue = match[2] !== undefined ? match[2] : ''

        const existing = map.get(name)
        if (existing) {
            existing.occurrences++
            if (!existing.hasDefault && hasDefault) {
                existing.defaultValue = defaultValue
                existing.hasDefault = true
            }
        } else {
            map.set(name, {
                name,
                defaultValue,
                hasDefault,
                occurrences: 1,
            })
        }
    }

    // 2. 匹配简单变量 $VAR
    const simpleRegex = /(?<!\$)\$([a-zA-Z_][a-zA-Z0-9_]*)(?![a-zA-Z0-9_{])/g
    while ((match = simpleRegex.exec(content)) !== null) {
        const name = match[1]
        if (!name) continue
        const existing = map.get(name)
        if (existing) {
            existing.occurrences++
        } else {
            map.set(name, {
                name,
                defaultValue: '',
                hasDefault: false,
                occurrences: 1,
            })
        }
    }

    return Array.from(map.values())
}

interface Props {
    serverId: string
    refreshSignal?: number
    onMutate?: () => void
}

interface MergedComposeItem {
    id: string // UUID (若为外部未关联项目则暂为空)
    name: string // Project Name
    isLocal: boolean
    localRecord?: DockerComposeRecord
    status: 'running' | 'partially_running' | 'stopped' | 'not_deployed'
    runningServices: number
    totalServices: number
    services: DockerComposeServiceInfo[]
    configFiles: string
    createdAt: string
    updatedAt: string
}

const DEFAULT_COMPOSE_NAME = 'nginx-web'
const DEFAULT_COMPOSE_YAML = `services:
  web:
    image: nginx:alpine
    container_name: nginx-web
    restart: always
    ports:
      - "8080:80"
`

export default function ComposeTab({ serverId, refreshSignal = 0, onMutate }: Props) {
    const { t } = useTranslation(['docker', 'common'])
    const { message } = AntApp.useApp()
    const [items, setItems] = useState<MergedComposeItem[]>([])
    const [loading, setLoading] = useState(false)
    const [busyProjects, setBusyProjects] = useState<Record<string, string>>({})
    const [busyContainers, setBusyContainers] = useState<Record<string, string>>({})
    const [filterState, setFilterState] = useState<'all' | 'running' | 'stopped' | 'not_deployed'>('all')
    const [searchKw, setSearchKw] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    const [copiedId, setCopiedId] = useState<string | null>(null)

    // 编辑 / 新建 Drawer 状态
    const [editorOpen, setEditorOpen] = useState(false)
    const [currentRecordId, setCurrentRecordId] = useState<string | null>(null) // null 表示新建
    const [projectName, setProjectName] = useState(DEFAULT_COMPOSE_NAME)
    const [yamlContent, setYamlContent] = useState(DEFAULT_COMPOSE_YAML)
    const [envVars, setEnvVars] = useState<Record<string, string>>({})
    const [forcePull, setForcePull] = useState(false)
    const [recreate, setRecreate] = useState(false)
    const [updating, setUpdating] = useState(false)
    const [aiPanelOpen, setAiPanelOpen] = useState(false)
    const [aiGenerating, setAiGenerating] = useState(false)
    const [preAiSnapshot, setPreAiSnapshot] = useState<{
        yamlContent: string
        projectName: string
    } | null>(null)

    // 实时扫描 Compose YAML 中引用的所有环境变量占位符
    const scannedEnvVars = useMemo(() => {
        return scanEnvVarsFromYaml(yamlContent)
    }, [yamlContent])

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
        message.info(t('compose.aiUndoSuccess', { defaultValue: '已回退至 AI 生成前的内容' }))
    }

    // 单个容器日志抽屉状态
    const [containerLogDrawer, setContainerLogDrawer] = useState<{
        open: boolean
        containerId: string
        containerName: string
    }>({
        open: false,
        containerId: '',
        containerName: '',
    })

    // 容器 Exec 终端模态框
    const [execTarget, setExecTarget] = useState<ContainerExecTarget | null>(null)


    // 核心数据拉取与合并逻辑 (本地 records + 远程 running stacks)
    const fetchData = useCallback(async () => {
        if (!serverId) return
        setLoading(true)
        try {
            const [localRecords, remoteStacks] = await Promise.all([
                API.dockerListComposeRecords(serverId).catch(() => [] as DockerComposeRecord[]),
                API.dockerListComposeStacks(serverId).catch(() => [] as DockerComposeStackInfo[]),
            ])

            const merged: MergedComposeItem[] = []
            const matchedRemoteNames = new Set<string>()

            // 1. 处理所有本地保存的 Compose 记录
            for (const rec of localRecords) {
                // 优先通过 UUID 匹配，其次通过 ProjectName 匹配
                const matchedStack = remoteStacks.find(
                    (s) =>
                        (s.uuid && s.uuid === rec.id) ||
                        s.name.toLowerCase() === rec.projectName.toLowerCase()
                )

                if (matchedStack) {
                    matchedRemoteNames.add(matchedStack.name)
                    merged.push({
                        id: rec.id,
                        name: rec.projectName,
                        isLocal: true,
                        localRecord: rec,
                        status: (matchedStack.status as any) || 'running',
                        runningServices: matchedStack.runningServices || 0,
                        totalServices: matchedStack.totalServices || 0,
                        services: matchedStack.services || [],
                        configFiles: matchedStack.configFiles || t('compose.tagLocalRecord', { defaultValue: '本地记录' }),
                        createdAt: rec.createdAt || matchedStack.createdAt,
                        updatedAt: rec.updatedAt || rec.createdAt,
                    })
                } else {
                    // 本地记录已保存，但远程容器未运行
                    merged.push({
                        id: rec.id,
                        name: rec.projectName,
                        isLocal: true,
                        localRecord: rec,
                        status: 'not_deployed',
                        runningServices: 0,
                        totalServices: 0,
                        services: [],
                        configFiles: t('compose.tagLocalYaml', { defaultValue: '本地记录 (docker-compose.yml)' }),
                        createdAt: rec.createdAt,
                        updatedAt: rec.updatedAt || rec.createdAt,
                    })
                }
            }

            // 2. 补齐远程探测到但本地未登记的外部项目
            for (const s of remoteStacks) {
                if (!matchedRemoteNames.has(s.name)) {
                    merged.push({
                        id: s.uuid || '',
                        name: s.name,
                        isLocal: false,
                        status: (s.status as any) || 'running',
                        runningServices: s.runningServices || 0,
                        totalServices: s.totalServices || 0,
                        services: s.services || [],
                        configFiles: s.configFiles || t('compose.tagExternalProject', { defaultValue: '外部项目' }),
                        createdAt: s.createdAt,
                        updatedAt: s.createdAt,
                    })
                }
            }

            setItems(merged)
        } catch (err: any) {
            message.error(t('compose.fetchFail', { defaultValue: '获取 Compose 列表失败: {{error}}', error: err.message || String(err) }))
        } finally {
            setLoading(false)
        }
    }, [serverId, t])

    useEffect(() => {
        fetchData()
    }, [fetchData])

    useEffect(() => {
        if (refreshSignal > 0) {
            fetchData()
        }
    }, [refreshSignal, fetchData])

    // 打开新建抽屉：自动填充默认示例
    const openCreateDrawer = () => {
        setCurrentRecordId(null)
        setProjectName(DEFAULT_COMPOSE_NAME)
        setYamlContent(DEFAULT_COMPOSE_YAML)
        setEnvVars({})
        setForcePull(false)
        setRecreate(false)
        setAiPanelOpen(false)
        setAiGenerating(false)
        setPreAiSnapshot(null)
        setEditorOpen(true)
    }

    // 打开编辑抽屉
    const openEditDrawer = (item: MergedComposeItem) => {
        setCurrentRecordId(item.id || null)
        setProjectName(item.name)
        if (item.localRecord?.yamlContent) {
            setYamlContent(item.localRecord.yamlContent)
        } else {
            // 外部项目尝试构造基础 YAML 模版
            setYamlContent(`# External Project: ${item.name}\nservices:\n` +
                (item.services && item.services.length > 0
                    ? item.services.map(svc => `  ${svc.serviceName}:\n    image: ${svc.image}\n`).join('')
                    : `  app:\n    image: alpine\n`))
        }
        const loadedEnv: Record<string, string> = {}
        if (item.localRecord?.envVars) {
            for (const [k, v] of Object.entries(item.localRecord.envVars)) {
                if (v !== undefined && v !== null) {
                    loadedEnv[k] = v
                }
            }
        }
        setEnvVars(loadedEnv)
        setForcePull(false)
        setRecreate(false)
        setAiPanelOpen(false)
        setAiGenerating(false)
        setPreAiSnapshot(null)
        setEditorOpen(true)
    }

    // 类似 docker compose up：智能增量更新，并在实例部署成功后保存本地记录
    const handleUpAndUpdate = async () => {
        const cleanName = projectName.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '')
        if (!cleanName) {
            message.warning(t('compose.reqProjectName', { defaultValue: '请输入有效的项目名称 (Project Name)' }))
            return
        }
        if (!yamlContent.trim()) {
            message.warning(t('compose.reqYaml', { defaultValue: '请输入 docker-compose.yml 编排内容' }))
            return
        }

        setUpdating(true)
        const hideLoading = message.loading(t('compose.upLoading', { defaultValue: '正在执行 Compose 智能更新部署 (docker compose up)...' }), 0)
        try {
            // 仅提取有用户自定义赋值的有效环境变量字典
            const finalEnvVars: Record<string, string> = {}
            for (const [k, v] of Object.entries(envVars)) {
                if (v !== undefined && v !== '') {
                    finalEnvVars[k] = v
                }
            }

            const record: DockerComposeRecord = {
                id: currentRecordId || '',
                serverId,
                projectName: cleanName,
                yamlContent: yamlContent.trim(),
                envVars: finalEnvVars,
                createdAt: '',
                updatedAt: '',
            }
            await API.dockerUpComposeStack(serverId, record, forcePull, recreate)
            hideLoading()
            message.success(t('compose.upSuccess', { defaultValue: 'Compose 项目 [{{name}}] 实例已成功启动', name: cleanName }))
            setEditorOpen(false)
            fetchData()
            onMutate?.()
        } catch (err: any) {
            hideLoading()
            AntModal.error({
                title: t('compose.deployFailTitle', { defaultValue: 'Compose 部署失败 (配置未落盘)' }),
                width: 600,
                content: (
                    <div style={{ marginTop: 8 }}>
                        <div style={{ marginBottom: 8, color: 'var(--text-dim)', fontSize: 13 }}>
                            {t('compose.deployFailDesc', { defaultValue: '容器未能成功启动，已自动清理本次创建的中间资源。本地 YAML 未保存或覆盖，请排查以下错误后重试：' })}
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
                            {err.message || String(err)}
                        </div>
                    </div>
                ),
            })
        } finally {
            setUpdating(false)
        }
    }

    // 强力联动删除：清理远程容器与网络，并移除本地记录
    const handleDelete = async (item: MergedComposeItem) => {
        if (busyProjects[item.name]) return
        setBusyProjects((prev) => ({ ...prev, [item.name]: 'delete' }))
        const hide = message.loading(t('compose.cleaningProject', { defaultValue: '正在清理并销毁项目 [{{name}}]...', name: item.name }), 0)
        try {
            if (item.isLocal && item.id) {
                await API.dockerDeleteComposeRecord(serverId, item.id)
            } else {
                await API.dockerControlComposeStack(serverId, item.name, 'down')
            }
            message.success(t('compose.deleteSuccess', { defaultValue: '项目 [{{name}}] 已彻底清理并移除', name: item.name }))
            fetchData()
            onMutate?.()
        } catch (err: any) {
            message.error(t('compose.deleteFail', { defaultValue: '删除清理失败: {{error}}', error: err.message || String(err) }))
        } finally {
            hide()
            setBusyProjects((prev) => {
                const next = { ...prev }
                delete next[item.name]
                return next
            })
        }
    }

    // 控制操作（start, stop, restart, down）
    const handleControl = async (name: string, action: string) => {
        if (busyProjects[name]) return
        setBusyProjects((prev) => ({ ...prev, [name]: action }))
        const hide = message.loading(t('compose.executingOp', { defaultValue: '正在执行 {{action}} 操作...', action: action.toUpperCase() }), 0)
        try {
            await API.dockerControlComposeStack(serverId, name, action)
            message.success(t('compose.opSuccess', { defaultValue: '操作 {{action}} 成功', action }))
            fetchData()
            onMutate?.()
        } catch (err: any) {
            message.error(t('compose.opFail', { defaultValue: '操作失败: {{error}}', error: err.message || String(err) }))
        } finally {
            hide()
            setBusyProjects((prev) => {
                const next = { ...prev }
                delete next[name]
                return next
            })
        }
    }

    // 单个服务容器控制（启动、停止、重启）
    const handleContainerControl = async (containerId: string, action: string) => {
        if (busyContainers[containerId]) return
        setBusyContainers((prev) => ({ ...prev, [containerId]: action }))
        const hide = message.loading(t('compose.containerExecuting', { defaultValue: '正在对容器执行 {{action}}...', action: action.toUpperCase() }), 0)
        try {
            await API.dockerControlContainer(serverId, containerId, action)
            message.success(t('compose.containerOpSuccess', { defaultValue: '容器 {{action}} 操作成功', action }))
            fetchData()
            onMutate?.()
        } catch (err: any) {
            message.error(t('compose.containerOpFail', { defaultValue: '容器操作失败: {{error}}', error: err.message || String(err) }))
        } finally {
            hide()
            setBusyContainers((prev) => {
                const next = { ...prev }
                delete next[containerId]
                return next
            })
        }
    }

    // 打开单个服务容器日志抽屉
    const openContainerLogs = (svc: DockerComposeServiceInfo) => {
        setContainerLogDrawer({
            open: true,
            containerId: svc.containerId,
            containerName: svc.containerName || svc.serviceName,
        })
    }


    const copyUUID = async (uuid: string) => {
        if (await copyText(uuid)) {
            setCopiedId(uuid)
            message.success(t('compose.copiedUuid', { defaultValue: 'UUID 已复制到剪贴板' }))
            setTimeout(() => setCopiedId(null), 2000)
        }
    }

    const filtered = items.filter((item) => {
        if (filterState === 'running' && item.status !== 'running') return false
        if (filterState === 'stopped' && item.status !== 'stopped') return false
        if (filterState === 'not_deployed' && item.status !== 'not_deployed') return false
        if (!searchKw) return true
        const kw = searchKw.toLowerCase()
        const matchName = item.name.toLowerCase().includes(kw)
        const matchId = item.id.toLowerCase().includes(kw)
        const matchService = item.services?.some(
            (svc) => svc.serviceName.toLowerCase().includes(kw) || svc.image.toLowerCase().includes(kw)
        )
        return matchName || matchId || matchService
    })

    const columns: ColumnsType<MergedComposeItem> = [
        {
            title: t('compose.colProject', { defaultValue: 'Compose 项目' }),
            key: 'name',
            width: 280,
            render: (_, record) => (
                <AntSpace size={10} align="start">
                    <div
                        style={{
                            width: 32,
                            height: 32,
                            borderRadius: 8,
                            background: record.isLocal ? 'var(--accent-soft)' : 'rgba(147, 51, 234, 0.12)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: record.isLocal ? 'var(--accent)' : '#9333ea',
                            marginTop: 2,
                            flexShrink: 0,
                        }}
                    >
                        <Layers size={18} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text)' }}>
                                {record.name}
                            </span>
                            {record.isLocal ? (
                                <AntTag color="blue" style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 6px' }}>
                                    {t('compose.tagLocal', { defaultValue: '本地受管' })}
                                </AntTag>
                            ) : (
                                <AntTag color="purple" style={{ margin: 0, fontSize: 10, lineHeight: '18px', padding: '0 6px' }}>
                                    {t('compose.tagExternal', { defaultValue: '外部容器' })}
                                </AntTag>
                            )}
                        </div>
                        {record.id ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                <span
                                    style={{
                                        fontSize: 11,
                                        fontFamily: 'var(--font-mono)',
                                        color: 'var(--text-dim)',
                                    }}
                                    title={record.id}
                                >
                                    UUID: {record.id.slice(0, 8)}...{record.id.slice(-4)}
                                </span>
                                <AntButton
                                    size="small"
                                    type="text"
                                    style={{ padding: '0 2px', height: 16 }}
                                    icon={copiedId === record.id ? <Check size={11} color="var(--ok)" /> : <Copy size={11} />}
                                    onClick={() => copyUUID(record.id)}
                                />
                            </div>
                        ) : (
                            <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t('compose.noLocalUuid', { defaultValue: '暂未生成本地 UUID' })}</span>
                        )}
                    </div>
                </AntSpace>
            ),
        },
        {
            title: t('compose.colRunStatus', { defaultValue: '运行状态' }),
            dataIndex: 'status',
            key: 'status',
            width: 140,
            render: (status: string) => {
                let badgeClass = s.statusStopped
                let label = t('compose.statusStopped', { defaultValue: '已停止' })
                if (status === 'running') {
                    badgeClass = s.statusRunning
                    label = t('compose.statusRunning', { defaultValue: '全部运行中' })
                } else if (status === 'partially_running') {
                    badgeClass = s.statusPaused
                    label = t('compose.statusPartiallyRunning', { defaultValue: '部分运行' })
                } else if (status === 'not_deployed') {
                    return (
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                            <AntTag style={{ margin: 0 }}>{t('compose.statusNotDeployed', { defaultValue: '未部署' })}</AntTag>
                        </span>
                    )
                }
                return (
                    <span className={`${s.statusBadge} ${badgeClass}`}>
                        {status === 'running' && <span className={s.pulseDot} />}
                        <span>{label}</span>
                    </span>
                )
            },
        },
        {
            title: t('compose.colServicesAndContainers', { defaultValue: '服务与容器' }),
            key: 'services',
            width: 170,
            render: (_, record) => {
                if (record.status === 'not_deployed') {
                    return <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>-</span>
                }
                const isAll = record.runningServices === record.totalServices && record.totalServices > 0
                return (
                    <AntTag color={isAll ? 'success' : record.runningServices > 0 ? 'warning' : 'default'}>
                        {t('compose.servicesRunning', { defaultValue: '{{running}} / {{total}} 服务运行中', running: record.runningServices, total: record.totalServices })}
                    </AntTag>
                )
            },
        },
        {
            title: t('compose.colConfigAndTime', { defaultValue: '配置与更新时间' }),
            key: 'time',
            render: (_, record) => (
                <div>
                    <div style={{ fontSize: 12, color: 'var(--text)' }}>
                        {record.updatedAt || record.createdAt || '-'}
                    </div>
                    <div
                        style={{
                            fontSize: 11,
                            color: 'var(--text-dim)',
                            fontFamily: 'var(--font-mono)',
                            marginTop: 2,
                        }}
                        title={record.configFiles}
                    >
                        {record.configFiles}
                    </div>
                </div>
            ),
        },
        {
            title: t('compose.colActions', { defaultValue: '操作' }),
            key: 'actions',
            width: 250,
            fixed: 'right',
            render: (_, record) => {
                const projBusy = busyProjects[record.name]
                return (
                <AntSpace size={4}>
                    <AntTooltip title={record.isLocal ? t('compose.editTooltip', { defaultValue: '编辑 YAML 配置并更新' }) : t('compose.claimTooltip', { defaultValue: '认领/导入为本地受管 Compose' })}>
                        <AntButton
                            size="small"
                            type={record.isLocal ? 'text' : 'link'}
                            icon={<Edit3 size={13} color={record.isLocal ? 'var(--accent)' : undefined} />}
                            onClick={() => openEditDrawer(record)}
                        >
                            {!record.isLocal ? t('compose.claimManage', { defaultValue: '认领受管' }) : undefined}
                        </AntButton>
                    </AntTooltip>

                    {record.status !== 'not_deployed' && (
                        <>
                            <AntTooltip title={t('compose.startAllTooltip', { defaultValue: '启动全部服务' })}>
                                <AntButton
                                    size="small"
                                    type="text"
                                    loading={projBusy === 'start'}
                                    disabled={!!projBusy && projBusy !== 'start'}
                                    icon={<Play size={13} color="var(--ok)" />}
                                    onClick={() => handleControl(record.name, 'start')}
                                />
                            </AntTooltip>

                            <AntTooltip title={t('compose.stopAllTooltip', { defaultValue: '停止全部服务' })}>
                                <AntButton
                                    size="small"
                                    type="text"
                                    loading={projBusy === 'stop'}
                                    disabled={!!projBusy && projBusy !== 'stop'}
                                    icon={<Square size={13} color="var(--warn)" />}
                                    onClick={() => handleControl(record.name, 'stop')}
                                />
                            </AntTooltip>

                            <AntTooltip title={t('compose.restartAllTooltip', { defaultValue: '重启所有服务' })}>
                                <AntButton
                                    size="small"
                                    type="text"
                                    loading={projBusy === 'restart'}
                                    disabled={!!projBusy && projBusy !== 'restart'}
                                    icon={<RotateCw size={13} color="var(--accent)" />}
                                    onClick={() => handleControl(record.name, 'restart')}
                                />
                            </AntTooltip>

                        </>
                    )}

                    <AntPopconfirm
                        title={t('compose.deleteConfirm', { defaultValue: '确定清理删除此项目？' })}
                        description={t('compose.deleteConfirmDesc', { defaultValue: '将联动停止并删除关联的远程容器。' })}
                        onConfirm={() => handleDelete(record)}
                        okText={t('common:confirm', { defaultValue: '确认' })}
                        cancelText={t('common:cancel', { defaultValue: '取消' })}
                        okButtonProps={{ danger: true }}
                        disabled={!!projBusy}
                    >
                        <AntTooltip title={t('compose.deleteTooltip', { defaultValue: '强力联动删除 (Down & Clean)' })}>
                            <AntButton
                                size="small"
                                type="text"
                                danger
                                loading={projBusy === 'delete'}
                                disabled={!!projBusy && projBusy !== 'delete'}
                                icon={<Trash2 size={13} />}
                            />
                        </AntTooltip>
                    </AntPopconfirm>
                </AntSpace>
                )
            },
        },
    ]

    const serviceSubColumns: ColumnsType<DockerComposeServiceInfo> = [
        {
            title: t('compose.colService', { defaultValue: '服务名' }),
            dataIndex: 'serviceName',
            width: 140,
            render: (name: string) => (
                <span style={{ fontWeight: 600, color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>
                    {name}
                </span>
            ),
        },
        {
            title: t('compose.colContainerName', { defaultValue: '容器名称' }),
            dataIndex: 'containerName',
            width: 180,
            render: (name: string, record) => (
                <span className={s.monoText} style={{ fontSize: 11.5 }}>
                    {name} <span style={{ color: 'var(--text-faint)' }}>({record.shortId})</span>
                </span>
            ),
        },
        {
            title: t('compose.colImage', { defaultValue: '镜像' }),
            dataIndex: 'image',
            render: (img: string) => (
                <span className={s.monoText} style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                    {img}
                </span>
            ),
        },
        {
            title: t('compose.colPorts', { defaultValue: '端口映射' }),
            dataIndex: 'ports',
            render: (ports: string) => (
                <span className={s.monoText} style={{ fontSize: 11.5, color: 'var(--text)' }}>
                    {ports || '-'}
                </span>
            ),
        },
        {
            title: t('compose.colStatus', { defaultValue: '状态' }),
            dataIndex: 'state',
            width: 100,
            render: (state: string) => {
                const isRunning = state === 'running'
                return (
                    <AntTag color={isRunning ? 'success' : 'default'} style={{ margin: 0 }}>
                        {state}
                    </AntTag>
                )
            },
        },
        {
            title: t('compose.colActions', { defaultValue: '操作' }),
            key: 'actions',
            width: 160,
            render: (_, record) => {
                const isRunning = record.state === 'running'
                const svcBusy = busyContainers[record.containerId]
                return (
                    <AntSpace size={4}>
                        {isRunning ? (
                            <>
                                <AntTooltip title={t('containers.stopTooltip', { defaultValue: '停止容器' })}>
                                    <AntButton
                                        size="small"
                                        type="text"
                                        loading={svcBusy === 'stop'}
                                        disabled={!!svcBusy && svcBusy !== 'stop'}
                                        icon={<Square size={13} color="var(--warn)" />}
                                        onClick={() => handleContainerControl(record.containerId, 'stop')}
                                    />
                                </AntTooltip>
                                <AntTooltip title={t('containers.restartTooltip', { defaultValue: '重启容器' })}>
                                    <AntButton
                                        size="small"
                                        type="text"
                                        loading={svcBusy === 'restart'}
                                        disabled={!!svcBusy && svcBusy !== 'restart'}
                                        icon={<RotateCw size={13} color="var(--accent)" />}
                                        onClick={() => handleContainerControl(record.containerId, 'restart')}
                                    />
                                </AntTooltip>
                            </>
                        ) : (
                            <AntTooltip title={t('containers.startTooltip', { defaultValue: '启动容器' })}>
                                <AntButton
                                    size="small"
                                    type="text"
                                    loading={svcBusy === 'start'}
                                    disabled={!!svcBusy && svcBusy !== 'start'}
                                    icon={<Play size={13} color="var(--ok)" />}
                                    onClick={() => handleContainerControl(record.containerId, 'start')}
                                />
                            </AntTooltip>
                        )}
                        <AntTooltip title={t('containers.logsTooltip', { defaultValue: '查看实时日志' })}>
                            <AntButton
                                size="small"
                                type="text"
                                icon={<FileText size={13} />}
                                onClick={() => openContainerLogs(record)}
                            />
                        </AntTooltip>
                        <AntTooltip title={t('containers.execTooltip', { defaultValue: '终端 (Exec)' })}>
                            <AntButton
                                size="small"
                                type="text"
                                disabled={!isRunning}
                                icon={<Terminal size={13} />}
                                onClick={() =>
                                    setExecTarget({
                                        type: 'docker',
                                        serverId,
                                        containerId: record.containerId,
                                        title: `${record.serviceName} (${record.containerName || record.shortId})`,
                                        image: record.image,
                                    })
                                }
                            />
                        </AntTooltip>
                    </AntSpace>
                )
            },
        },
    ]

    return (
        <div>
            {/* 顶部工具栏 */}
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <AntRadio.Group
                        value={filterState}
                        onChange={(e) => {
                            setFilterState(e.target.value)
                            setPage(1)
                        }}
                        buttonStyle="solid"
                        size="small"
                    >
                        <AntRadio.Button value="all">{t('compose.filterAll', { defaultValue: '全部 ({{count}})', count: items.length })}</AntRadio.Button>
                        <AntRadio.Button value="running">
                            {t('compose.filterRunning', { defaultValue: '运行中 ({{count}})', count: items.filter((s) => s.status === 'running').length })}
                        </AntRadio.Button>
                        <AntRadio.Button value="stopped">
                            {t('compose.filterStopped', { defaultValue: '已停止 ({{count}})', count: items.filter((s) => s.status === 'stopped').length })}
                        </AntRadio.Button>
                        <AntRadio.Button value="not_deployed">
                            {t('compose.filterNotDeployed', { defaultValue: '未部署 ({{count}})', count: items.filter((s) => s.status === 'not_deployed').length })}
                        </AntRadio.Button>
                    </AntRadio.Group>

                    <AntInput
                        placeholder={t('compose.searchPlaceholder', { defaultValue: '搜索项目名称 / UUID / 服务 / 镜像...' })}
                        prefix={<Search size={13} color="var(--text-dim)" />}
                        value={searchKw}
                        onChange={(e) => {
                            setSearchKw(e.target.value)
                            setPage(1)
                        }}
                        style={{ width: 280 }}
                        size="small"
                        allowClear
                    />
                </div>

                <div className={s.toolbarRight}>
                    <AntButton
                        type="primary"
                        icon={<Plus size={14} />}
                        size="small"
                        onClick={openCreateDrawer}
                    >
                        {t('compose.newBtn', { defaultValue: '新建' })}
                    </AntButton>
                    <AntButton
                        icon={<RefreshCw size={13} className={loading ? 'animate-spin' : ''} />}
                        size="small"
                        onClick={fetchData}
                    >
                        {t('common:refresh', { defaultValue: '刷新' })}
                    </AntButton>
                </div>
            </div>

            {/* Compose 项目列表表格 */}
            <AntTable
                columns={columns}
                dataSource={filtered}
                rowKey={(r) => r.id || r.name}
                loading={loading}
                size="small"
                expandable={{
                    expandedRowRender: (record) => (
                        <div style={{ margin: '8px 0', padding: '10px 14px', background: 'var(--bg-2)', borderRadius: 6 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: 'var(--text-dim)' }}>
                                {t('compose.serviceListTitle', { defaultValue: '项目内服务列表 ({{count}} 个服务)', count: record.services?.length || 0 })}
                            </div>
                            <AntTable
                                columns={serviceSubColumns}
                                dataSource={record.services || []}
                                rowKey="containerId"
                                pagination={false}
                                size="small"
                            />
                        </div>
                    ),
                    rowExpandable: (record) => (record.services?.length ?? 0) > 0,
                }}
                pagination={{
                    current: page,
                    pageSize: pageSize,
                    total: filtered.length,
                    showSizeChanger: true,
                    pageSizeOptions: ['10', '20', '50', '100'],
                    showTotal: (total, range) => t('common:paginationTotal', { defaultValue: `第 ${range[0]}-${range[1]} 条 / 共 ${total} 条`, from: range[0], to: range[1], total }),
                    onChange: (p, ps) => {
                        setPage(p)
                        setPageSize(ps)
                    },
                }}
            />

            {/* 新建 / 编辑 Compose YAML 抽屉 */}
            <AntDrawer
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' }}>
                        <Layers size={17} color="var(--accent)" style={{ flexShrink: 0 }} />
                        <span style={{ fontWeight: 600, fontSize: 14.5, color: 'var(--text)' }}>
                            {currentRecordId ? t('compose.editTitle', { defaultValue: '编辑 Compose 配置' }) : t('compose.newTitle', { defaultValue: '新建 Docker Compose 项目' })}
                        </span>
                        {currentRecordId && projectName && (
                            <AntTag
                                color="blue"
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
                            </AntTag>
                        )}
                    </div>
                }
                open={editorOpen}
                onClose={() => !updating && !aiGenerating && setEditorOpen(false)}
                width={780}
                extra={
                    <AntSpace size={8}>
                        <AntButton
                            onClick={() => setEditorOpen(false)}
                            disabled={updating || aiGenerating}
                        >
                            {t('common:cancel', { defaultValue: '取消' })}
                        </AntButton>
                        <AntButton
                            type="primary"
                            icon={<Check size={13} />}
                            loading={updating}
                            disabled={aiGenerating}
                            onClick={handleUpAndUpdate}
                        >
                            {t('compose.saveBtn', { defaultValue: '保存' })}
                        </AntButton>
                    </AntSpace>
                }
            >
                <AntSpace orientation="vertical" size={16} style={{ width: '100%' }}>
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
                                {t('compose.projectNameLabel', { defaultValue: '项目名称' })}<span style={{ color: 'var(--danger)' }}>*</span>
                            </span>
                            {currentRecordId && (
                                <AntTooltip title={t('compose.uuidTooltip', { defaultValue: '完整 UUID: {{id}}（点击复制）', id: currentRecordId })}>
                                    <span
                                        onClick={() => copyUUID(currentRecordId)}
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
                                </AntTooltip>
                            )}
                        </div>
                        <AntInput
                            placeholder={t('compose.projectNamePlaceholder', { defaultValue: '例如: my-web-app (仅限小写英文、数字与横杠)' })}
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
                                {t('compose.composeContentLabel', { defaultValue: '编排内容' })} <span style={{ color: 'var(--danger)' }}>*</span>
                            </span>
                            <AntSpace size={8}>
                                {preAiSnapshot && !aiGenerating && (
                                    <AntButton
                                        size="small"
                                        icon={<Undo2 size={12} />}
                                        onClick={handleUndoAi}
                                    >
                                        {t('compose.aiUndoBtn', { defaultValue: '回退生成前内容' })}
                                    </AntButton>
                                )}
                                <AntButton
                                    size="small"
                                    type={aiPanelOpen ? 'primary' : 'default'}
                                    ghost={aiPanelOpen}
                                    icon={<Sparkles size={12} />}
                                    disabled={updating || aiGenerating}
                                    onClick={() => setAiPanelOpen((v) => !v)}
                                >
                                    {t('compose.aiGenerateBtn', { defaultValue: 'AI 生成 Compose' })}
                                </AntButton>
                                <AntButton
                                    size="small"
                                    icon={<RotateCcw size={12} />}
                                    disabled={aiGenerating}
                                    onClick={() => setYamlContent('')}
                                >
                                    {t('compose.clearBtn', { defaultValue: '清空' })}
                                </AntButton>
                                <AntButton
                                    size="small"
                                    icon={<Copy size={12} />}
                                    onClick={async () => {
                                        if (!yamlContent) {
                                            message.info(t('compose.noYamlToCopy', { defaultValue: '当前没有可复制的编排内容' }))
                                            return
                                        }
                                        if (await copyText(yamlContent)) {
                                            message.success(t('compose.copiedYaml', { defaultValue: '编排内容已复制到剪贴板' }))
                                        }
                                    }}
                                >
                                    {t('compose.copyBtn', { defaultValue: '复制' })}
                                </AntButton>
                            </AntSpace>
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
                            placeholder={t('compose.editorPlaceholder', { defaultValue: '在此输入或编辑 docker-compose.yml 内容...' })}
                        />
                    </div>

                    {/* 环境变量 (.env) 自动扫描与配置折叠面板 */}
                    <AntCollapse
                        size="small"
                        defaultActiveKey={['env-vars']}
                        style={{
                            background: 'var(--bg-2)',
                            borderRadius: 6,
                            border: '1px solid var(--border)',
                        }}
                        items={[
                            {
                                key: 'env-vars',
                                label: (
                                    <div
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            width: '100%',
                                            paddingRight: 8,
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                            <Sliders size={14} color="var(--accent)" />
                                            <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--text)' }}>
                                                {t('compose.envPanelTitle', { defaultValue: '环境变量' })}
                                            </span>
                                            {scannedEnvVars.length > 0 ? (
                                                <AntTag color="blue" style={{ fontSize: 11, margin: 0 }}>
                                                    {t('compose.envDetectedCount', { defaultValue: '检测到 {{count}} 个变量', count: scannedEnvVars.length })}
                                                </AntTag>
                                            ) : (
                                                <AntTag style={{ fontSize: 11, margin: 0, color: 'var(--text-faint)' }}>
                                                    {t('compose.envNoneDetected', { defaultValue: '未检测到变量占位符' })}
                                                </AntTag>
                                            )}
                                            {scannedEnvVars.filter(
                                                (v) => (envVars[v.name] === undefined || envVars[v.name] === '') && !v.hasDefault
                                            ).length > 0 && (
                                                    <AntTag color="warning" style={{ fontSize: 11, margin: 0 }}>
                                                        {t('compose.envMissingRequired', {
                                                            defaultValue: '{{count}} 个必填项未设值',
                                                            count: scannedEnvVars.filter((v) => (envVars[v.name] === undefined || envVars[v.name] === '') && !v.hasDefault).length,
                                                        })}
                                                    </AntTag>
                                                )}
                                        </div>
                                        {scannedEnvVars.length > 0 && (
                                            <span style={{ fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                                                {t('compose.envCustomized', {
                                                    defaultValue: '已自定义: {{configured}} / 默认值: {{defaults}}',
                                                    configured: scannedEnvVars.filter((v) => envVars[v.name] !== undefined && envVars[v.name] !== '').length,
                                                    defaults: scannedEnvVars.filter((v) => (envVars[v.name] === undefined || envVars[v.name] === '') && v.hasDefault).length,
                                                })}
                                            </span>
                                        )}
                                    </div>
                                ),
                                children: (
                                    <div>
                                        {scannedEnvVars.length === 0 ? (
                                            <div
                                                style={{
                                                    padding: '14px 16px',
                                                    textAlign: 'center',
                                                    color: 'var(--text-dim)',
                                                    fontSize: 12,
                                                    background: 'var(--bg-1)',
                                                    borderRadius: 6,
                                                    border: '1px dashed var(--border)',
                                                    lineHeight: 1.6,
                                                }}
                                            >
                                                {t('compose.envEmptyTip', {
                                                    defaultValue: '当前 Compose YAML 中未引用 ${VAR} 占位符。可在 YAML 中直接键入或粘贴如 ${APP_PORT:-8080} 或 ${DB_PASSWORD}，系统将实时自动扫描并在此提供变量赋值。'
                                                })}
                                            </div>
                                        ) : (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                                <div
                                                    style={{
                                                        display: 'grid',
                                                        gridTemplateColumns: '200px 150px 1fr 85px',
                                                        gap: 10,
                                                        padding: '6px 12px',
                                                        background: 'var(--bg-3)',
                                                        borderRadius: 4,
                                                        fontSize: 12,
                                                        fontWeight: 500,
                                                        color: 'var(--text-dim)',
                                                        alignItems: 'center',
                                                    }}
                                                >
                                                    <span>{t('compose.colEnvName', { defaultValue: '变量名称' })}</span>
                                                    <span>{t('compose.colEnvDefault', { defaultValue: '默认值 (Default)' })}</span>
                                                    <span>{t('compose.colEnvValue', { defaultValue: '实际配置值 (.env Value)' })}</span>
                                                    <span style={{ textAlign: 'center' }}>{t('compose.colEnvStatus', { defaultValue: '生效状态' })}</span>
                                                </div>

                                                {scannedEnvVars.map((v) => {
                                                    const userVal = envVars[v.name]
                                                    const isConfigured = userVal !== undefined && userVal !== ''
                                                    const isUsingDefault = !isConfigured && v.hasDefault

                                                    return (
                                                        <div
                                                            key={v.name}
                                                            style={{
                                                                display: 'grid',
                                                                gridTemplateColumns: '200px 150px 1fr 85px',
                                                                gap: 10,
                                                                padding: '7px 12px',
                                                                background: 'var(--bg-1)',
                                                                borderRadius: 6,
                                                                border: '1px solid var(--border)',
                                                                alignItems: 'center',
                                                            }}
                                                        >
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                                                                <code
                                                                    style={{
                                                                        fontFamily: 'var(--font-mono)',
                                                                        fontSize: 12,
                                                                        color: 'var(--accent)',
                                                                        fontWeight: 600,
                                                                        overflow: 'hidden',
                                                                        textOverflow: 'ellipsis',
                                                                        whiteSpace: 'nowrap',
                                                                    }}
                                                                    title={`\${${v.name}}`}
                                                                >
                                                                    ${v.name}
                                                                </code>
                                                                {v.occurrences > 1 && (
                                                                    <span
                                                                        style={{
                                                                            fontSize: 10,
                                                                            color: 'var(--text-faint)',
                                                                            background: 'var(--bg-2)',
                                                                            padding: '1px 5px',
                                                                            borderRadius: 3,
                                                                            flexShrink: 0,
                                                                        }}
                                                                        title={t('compose.envReferencedTimes', { defaultValue: '在 YAML 中引用了 {{count}} 次', count: v.occurrences })}
                                                                    >
                                                                        x{v.occurrences}
                                                                    </span>
                                                                )}
                                                            </div>

                                                            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                {v.hasDefault ? (
                                                                    <code
                                                                        style={{
                                                                            fontSize: 11,
                                                                            color: 'var(--text-dim)',
                                                                            background: 'var(--bg-2)',
                                                                            padding: '2px 6px',
                                                                            borderRadius: 4,
                                                                            fontFamily: 'var(--font-mono)',
                                                                        }}
                                                                        title={v.defaultValue}
                                                                    >
                                                                        {v.defaultValue === '' ? t('compose.emptyValue', { defaultValue: '<空>' }) : v.defaultValue}
                                                                    </code>
                                                                ) : (
                                                                    <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>{t('compose.envNoDefault', { defaultValue: '无默认值' })}</span>
                                                                )}
                                                            </div>

                                                            <div>
                                                                <AntInput
                                                                    size="small"
                                                                    placeholder={v.hasDefault ? t('compose.envPlaceholderWithDefault', { defaultValue: '默认: {{default}}', default: v.defaultValue }) : t('compose.envPlaceholderRequired', { defaultValue: '请输入环境变量值（必填）' })}
                                                                    value={userVal ?? ''}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value
                                                                        setEnvVars((prev) => ({
                                                                            ...prev,
                                                                            [v.name]: val,
                                                                        }))
                                                                    }}
                                                                    allowClear
                                                                    style={{
                                                                        fontFamily: 'var(--font-mono)',
                                                                        fontSize: 12,
                                                                    }}
                                                                    prefix={
                                                                        <span style={{ color: 'var(--text-faint)', fontSize: 11, marginRight: 2 }}>=</span>
                                                                    }
                                                                />
                                                            </div>

                                                            <div style={{ textAlign: 'center' }}>
                                                                {isConfigured ? (
                                                                    <AntTag color="green" style={{ fontSize: 11, margin: 0 }}>
                                                                        {t('compose.envStatusConfigured', { defaultValue: '已自定义' })}
                                                                    </AntTag>
                                                                ) : isUsingDefault ? (
                                                                    <AntTag color="default" style={{ fontSize: 11, margin: 0, color: 'var(--text-dim)' }}>
                                                                        {t('compose.envStatusDefault', { defaultValue: '使用默认' })}
                                                                    </AntTag>
                                                                ) : (
                                                                    <AntTag color="warning" style={{ fontSize: 11, margin: 0 }}>
                                                                        {t('compose.envStatusMissing', { defaultValue: '未配置' })}
                                                                    </AntTag>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )}
                                    </div>
                                ),
                            },
                        ]}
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
                            <AntSwitch checked={forcePull} onChange={setForcePull} size="small" />
                            <span style={{ fontSize: 12 }}>{t('compose.forcePull', { defaultValue: '强制拉取最新镜像 (Force Pull)' })}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <AntSwitch checked={recreate} onChange={setRecreate} size="small" />
                            <span style={{ fontSize: 12 }}>{t('compose.forceRecreate', { defaultValue: '强制全量重建容器 (Force Recreate)' })}</span>
                        </div>
                    </div>
                </AntSpace>
            </AntDrawer>

            {/* 单个服务容器实时日志抽屉 */}
            <ContainerLogsDrawer
                open={containerLogDrawer.open}
                serverId={serverId}
                containerId={containerLogDrawer.containerId}
                containerName={containerLogDrawer.containerName}
                onClose={() =>
                    setContainerLogDrawer({
                        open: false,
                        containerId: '',
                        containerName: '',
                    })
                }
            />

            {/* 统一容器交互式终端 */}
            <ContainerTerminalModal
                open={!!execTarget}
                onClose={() => setExecTarget(null)}
                target={execTarget}
            />
        </div>
    )
}
