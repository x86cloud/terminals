import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import { copyText } from '@/utils'
import type { DockerComposeRecord, DockerComposeStackInfo } from '@/types'
import type { MergedComposeItem } from './composeEnvUtils'

interface UseComposeStacksOptions {
    serverId: string
    isActive?: boolean
    refreshSignal: number
    onMutate?: () => void
}

export function useComposeStacks({
    serverId,
    isActive = true,
    refreshSignal,
    onMutate,
}: UseComposeStacksOptions) {
    const { t } = useTranslation(['docker', 'common'])

    const [items, setItems] = useState<MergedComposeItem[]>([])
    const [loading, setLoading] = useState(false)
    const [autoRefreshMs, setAutoRefreshMs] = useState<number>(0)
    const [busyProjects, setBusyProjects] = useState<Record<string, string>>({})
    const [busyContainers, setBusyContainers] = useState<Record<string, string>>({})
    const [filterState, setFilterState] = useState<'all' | 'running' | 'stopped' | 'not_deployed'>('all')
    const [searchKw, setSearchKw] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    const [copiedId, setCopiedId] = useState<string | null>(null)

    const [stackLogDrawer, setStackLogDrawer] = useState<{
        open: boolean
        projectName: string
        tail: number
        loading: boolean
        content: string
        error: string
    }>({
        open: false,
        projectName: '',
        tail: 200,
        loading: false,
        content: '',
        error: '',
    })

    const reqSeqRef = useRef(0)
    const stackLogSeqRef = useRef(0)
    const busyProjectsRef = useRef(busyProjects)
    const busyContainersRef = useRef(busyContainers)
    busyProjectsRef.current = busyProjects
    busyContainersRef.current = busyContainers

    const fetchData = useCallback(async (silent = false) => {
        if (!serverId) return
        const seq = ++reqSeqRef.current
        if (!silent) setLoading(true)
        try {
            const [recordsRes, stacksRes] = await Promise.allSettled([
                API.dockerListComposeRecords(serverId),
                API.dockerListComposeStacks(serverId),
            ])
            if (seq !== reqSeqRef.current) return

            const localRecords: DockerComposeRecord[] =
                recordsRes.status === 'fulfilled' ? recordsRes.value : []
            const remoteStacks: DockerComposeStackInfo[] =
                stacksRes.status === 'fulfilled' ? stacksRes.value : []

            if (recordsRes.status === 'rejected' && stacksRes.status === 'rejected') {
                const err = stacksRes.reason || recordsRes.reason
                toast.error(
                    t('compose.fetchFail', {
                        defaultValue: '获取 Compose 列表失败: {{error}}',
                        error: err?.message || String(err),
                    })
                )
            } else if (stacksRes.status === 'rejected') {
                toast.warning(
                    t('compose.fetchRemoteFail', {
                        defaultValue: '获取远程 Compose 状态失败: {{error}}',
                        error: stacksRes.reason?.message || String(stacksRes.reason),
                    })
                )
            } else if (recordsRes.status === 'rejected') {
                toast.warning(
                    t('compose.fetchLocalFail', {
                        defaultValue: '读取本地 Compose 记录失败: {{error}}',
                        error: recordsRes.reason?.message || String(recordsRes.reason),
                    })
                )
            }

            const merged: MergedComposeItem[] = []
            const matchedRemoteNames = new Set<string>()

            for (const rec of localRecords) {
                const matchedStack = remoteStacks.find(
                    (st) =>
                        (st.uuid && st.uuid === rec.id) ||
                        st.name.toLowerCase() === rec.projectName.toLowerCase()
                )

                if (matchedStack) {
                    matchedRemoteNames.add(matchedStack.name)
                    merged.push({
                        id: rec.id,
                        name: rec.projectName,
                        isLocal: true,
                        localRecord: rec,
                        status: (matchedStack.status as MergedComposeItem['status']) || 'running',
                        runningServices: matchedStack.runningServices || 0,
                        totalServices: matchedStack.totalServices || 0,
                        services: matchedStack.services || [],
                        configFiles:
                            matchedStack.configFiles ||
                            t('compose.tagLocalRecord', { defaultValue: '本地记录' }),
                        createdAt: rec.createdAt || matchedStack.createdAt,
                        updatedAt: rec.updatedAt || rec.createdAt,
                    })
                } else {
                    merged.push({
                        id: rec.id,
                        name: rec.projectName,
                        isLocal: true,
                        localRecord: rec,
                        status: 'not_deployed',
                        runningServices: 0,
                        totalServices: 0,
                        services: [],
                        configFiles: t('compose.tagLocalYaml', {
                            defaultValue: '本地记录 (docker-compose.yml)',
                        }),
                        createdAt: rec.createdAt,
                        updatedAt: rec.updatedAt || rec.createdAt,
                    })
                }
            }

            for (const st of remoteStacks) {
                if (!matchedRemoteNames.has(st.name)) {
                    merged.push({
                        id: st.uuid || '',
                        name: st.name,
                        isLocal: false,
                        status: (st.status as MergedComposeItem['status']) || 'running',
                        runningServices: st.runningServices || 0,
                        totalServices: st.totalServices || 0,
                        services: st.services || [],
                        configFiles:
                            st.configFiles ||
                            t('compose.tagExternalProject', { defaultValue: '外部项目' }),
                        createdAt: st.createdAt,
                        updatedAt: st.createdAt,
                    })
                }
            }

            setItems(merged)
        } finally {
            if (seq === reqSeqRef.current && !silent) {
                setLoading(false)
            }
        }
    }, [serverId, t])

    useEffect(() => {
        void fetchData(false)
    }, [fetchData])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchData(false)
        }
    }, [refreshSignal, fetchData])

    useEffect(() => {
        if (!autoRefreshMs || !isActive) return
        const timer = window.setInterval(() => {
            if (
                Object.keys(busyProjectsRef.current).length === 0 &&
                Object.keys(busyContainersRef.current).length === 0
            ) {
                void fetchData(true)
            }
        }, autoRefreshMs)
        return () => window.clearInterval(timer)
    }, [autoRefreshMs, isActive, fetchData])

    const handleDelete = async (item: MergedComposeItem, removeVolumes = false) => {
        if (busyProjects[item.name]) return
        setBusyProjects((prev) => ({ ...prev, [item.name]: 'delete' }))
        const hide = toast.loading(
            t('compose.cleaningProject', {
                defaultValue: '正在清理并销毁项目 [{{name}}]...',
                name: item.name,
            }),
            0
        )
        try {
            if (item.isLocal && item.id) {
                await API.dockerDeleteComposeRecord(serverId, item.id, removeVolumes)
            } else {
                await API.dockerControlComposeStack(serverId, item.name, 'down', removeVolumes)
            }
            toast.success(
                removeVolumes
                    ? t('compose.deleteWithVolSuccess', {
                          defaultValue: '项目 [{{name}}] 容器、网络及关联数据卷已清理移除',
                          name: item.name,
                      })
                    : t('compose.deleteSuccess', {
                          defaultValue: '项目 [{{name}}] 已清理移除（数据卷已保留）',
                          name: item.name,
                      })
            )
            void fetchData()
            onMutate?.()
        } catch (err: any) {
            toast.error(
                t('compose.deleteFail', {
                    defaultValue: '删除清理失败: {{error}}',
                    error: err.message || String(err),
                })
            )
        } finally {
            hide()
            setBusyProjects((prev) => {
                const next = { ...prev }
                delete next[item.name]
                return next
            })
        }
    }

    const handleControl = async (name: string, action: string) => {
        if (busyProjects[name]) return
        setBusyProjects((prev) => ({ ...prev, [name]: action }))
        const hide = toast.loading(
            t('compose.executingOp', {
                defaultValue: '正在执行 {{action}} 操作...',
                action: action.toUpperCase(),
            }),
            0
        )
        try {
            await API.dockerControlComposeStack(serverId, name, action)
            toast.success(t('compose.opSuccess', { defaultValue: '操作 {{action}} 成功', action }))
            void fetchData()
            onMutate?.()
        } catch (err: any) {
            toast.error(
                t('compose.opFail', {
                    defaultValue: '操作失败: {{error}}',
                    error: err.message || String(err),
                })
            )
        } finally {
            hide()
            setBusyProjects((prev) => {
                const next = { ...prev }
                delete next[name]
                return next
            })
        }
    }

    const handleContainerControl = async (containerId: string, action: string) => {
        if (busyContainers[containerId]) return
        setBusyContainers((prev) => ({ ...prev, [containerId]: action }))
        const hide = toast.loading(
            t('compose.containerExecuting', {
                defaultValue: '正在对容器执行 {{action}}...',
                action: action.toUpperCase(),
            }),
            0
        )
        try {
            await API.dockerControlContainer(serverId, containerId, action)
            toast.success(
                t('compose.containerOpSuccess', {
                    defaultValue: '容器 {{action}} 操作成功',
                    action,
                })
            )
            void fetchData()
            onMutate?.()
        } catch (err: any) {
            toast.error(
                t('compose.containerOpFail', {
                    defaultValue: '容器操作失败: {{error}}',
                    error: err.message || String(err),
                })
            )
        } finally {
            hide()
            setBusyContainers((prev) => {
                const next = { ...prev }
                delete next[containerId]
                return next
            })
        }
    }

    const fetchStackLogs = useCallback(
        async (projectName: string, tail = 200) => {
            if (!serverId || !projectName) return
            const seq = ++stackLogSeqRef.current
            setStackLogDrawer((prev) => ({
                ...prev,
                open: true,
                projectName,
                tail,
                loading: true,
                error: '',
            }))
            try {
                const logs = await API.dockerGetComposeStackLogs(serverId, projectName, tail)
                if (seq !== stackLogSeqRef.current) return
                setStackLogDrawer((prev) => ({
                    ...prev,
                    loading: false,
                    content: logs || '',
                }))
            } catch (err: any) {
                if (seq !== stackLogSeqRef.current) return
                setStackLogDrawer((prev) => ({
                    ...prev,
                    loading: false,
                    error: err?.message || String(err),
                }))
            }
        },
        [serverId]
    )

    const closeStackLogs = useCallback(() => {
        stackLogSeqRef.current += 1
        setStackLogDrawer((prev) => ({ ...prev, open: false }))
    }, [])

    const copyUUID = async (uuid: string) => {
        if (await copyText(uuid)) {
            setCopiedId(uuid)
            toast.success(t('compose.copiedUuid', { defaultValue: 'UUID 已复制到剪贴板' }))
            setTimeout(() => setCopiedId(null), 2000)
        }
    }

    const filtered = useMemo(() => {
        return items.filter((item) => {
            if (filterState === 'running' && item.status !== 'running') return false
            if (filterState === 'stopped' && item.status !== 'stopped') return false
            if (filterState === 'not_deployed' && item.status !== 'not_deployed') return false
            if (!searchKw) return true
            const kw = searchKw.toLowerCase()
            const matchName = item.name.toLowerCase().includes(kw)
            const matchId = item.id.toLowerCase().includes(kw)
            const matchService = item.services?.some(
                (svc) =>
                    svc.serviceName.toLowerCase().includes(kw) ||
                    svc.image.toLowerCase().includes(kw)
            )
            return matchName || matchId || matchService
        })
    }, [items, filterState, searchKw])

    return {
        items,
        filtered,
        loading,
        autoRefreshMs,
        setAutoRefreshMs,
        busyProjects,
        busyContainers,
        filterState,
        setFilterState,
        searchKw,
        setSearchKw,
        page,
        setPage,
        pageSize,
        setPageSize,
        copiedId,
        copyUUID,
        fetchData,
        handleDelete,
        handleControl,
        handleContainerControl,
        stackLogDrawer,
        fetchStackLogs,
        closeStackLogs,
    }
}
