import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App } from 'antd'
import { useTranslation } from 'react-i18next'
import { API } from '@/api'
import type { DockerContainerInfo } from '@/types'

interface UseContainersOptions {
    serverId: string
    isActive: boolean
    refreshSignal: number
    onMutate?: () => void
}

export function useContainers({
    serverId,
    isActive,
    refreshSignal,
    onMutate,
}: UseContainersOptions) {
    const { t } = useTranslation(['docker', 'common'])
    const { message } = App.useApp()

    const [containers, setContainers] = useState<DockerContainerInfo[]>([])
    const [loading, setLoading] = useState(false)
    const [busyMap, setBusyMap] = useState<Record<string, string>>({})
    const busyMapRef = useRef(busyMap)
    busyMapRef.current = busyMap

    const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([])
    const [batchBusy, setBatchBusy] = useState(false)
    const [autoRefreshMs, setAutoRefreshMs] = useState<number>(0)

    const [filterState, setFilterState] = useState<'all' | 'running' | 'stopped'>('all')
    const [searchKw, setSearchKw] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)

    const [inspectModal, setInspectModal] = useState<{
        open: boolean
        title: string
        json: string
    }>({ open: false, title: '', json: '' })

    const reqSeqRef = useRef(0)

    const fetchContainers = useCallback(
        async (quiet = false) => {
            if (!serverId) return
            const seq = ++reqSeqRef.current
            if (!quiet) setLoading(true)
            try {
                const list = await API.dockerListContainers(serverId, true)
                if (seq !== reqSeqRef.current) return
                setContainers(list)
                const aliveIds = new Set(list.map((c) => c.id))
                setSelectedRowKeys((prev) => prev.filter((k) => aliveIds.has(String(k))))
            } catch (err: any) {
                if (seq !== reqSeqRef.current) return
                if (!quiet) {
                    message.error(
                        t('containers.fetchFail', {
                            defaultValue: '获取容器列表失败: {{error}}',
                            error: err.message || String(err),
                        })
                    )
                }
            } finally {
                if (seq === reqSeqRef.current && !quiet) {
                    setLoading(false)
                }
            }
        },
        [serverId, message, t]
    )

    useEffect(() => {
        void fetchContainers(false)
    }, [fetchContainers])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchContainers(false)
        }
    }, [refreshSignal, fetchContainers])

    useEffect(() => {
        if (!autoRefreshMs || !isActive) return
        const timer = window.setInterval(() => {
            if (Object.keys(busyMapRef.current).length === 0) {
                void fetchContainers(true)
            }
        }, autoRefreshMs)
        return () => window.clearInterval(timer)
    }, [autoRefreshMs, isActive, fetchContainers])

    const actionPendingLabel = (action: string): string => {
        switch (action) {
            case 'start':
                return t('containers.pendingStart', { defaultValue: '启动中...' })
            case 'stop':
                return t('containers.pendingStop', { defaultValue: '停止中...' })
            case 'restart':
                return t('containers.pendingRestart', { defaultValue: '重启中...' })
            case 'pause':
                return t('containers.pendingPause', { defaultValue: '暂停中...' })
            case 'unpause':
                return t('containers.pendingUnpause', { defaultValue: '恢复中...' })
            case 'remove':
            case 'forceremove':
                return t('containers.pendingRemove', { defaultValue: '删除中...' })
            default:
                return action
        }
    }

    const actionSuccessLabel = (action: string, name: string): string => {
        switch (action) {
            case 'start':
                return t('containers.startedToast', { defaultValue: '容器 [{{name}}] 已启动', name })
            case 'stop':
                return t('containers.stoppedToast', { defaultValue: '容器 [{{name}}] 已停止', name })
            case 'restart':
                return t('containers.restartedToast', { defaultValue: '容器 [{{name}}] 重启完成', name })
            case 'pause':
                return t('containers.pausedToast', { defaultValue: '容器 [{{name}}] 已暂停', name })
            case 'unpause':
                return t('containers.unpausedToast', { defaultValue: '容器 [{{name}}] 已恢复运行', name })
            case 'remove':
            case 'forceremove':
                return t('containers.removedToast', { defaultValue: '容器 [{{name}}] 已删除', name })
            default:
                return `${name}: ${action}`
        }
    }

    const handleControl = async (record: DockerContainerInfo, action: string) => {
        if (busyMap[record.id]) return
        const displayName = record.name || record.shortId
        setBusyMap((prev) => ({ ...prev, [record.id]: action }))
        const hide = message.loading(`[${displayName}] ${actionPendingLabel(action)}`, 0)
        try {
            await API.dockerControlContainer(serverId, record.id, action)
            message.success(actionSuccessLabel(action, displayName))
            await fetchContainers(true)
            onMutate?.()
        } catch (err: any) {
            message.error(
                t('containers.opFail', {
                    defaultValue: '操作失败: {{error}}',
                    error: err.message || String(err),
                })
            )
        } finally {
            hide()
            setBusyMap((prev) => {
                const next = { ...prev }
                delete next[record.id]
                return next
            })
        }
    }

    const handleBatchAction = async (action: 'start' | 'stop' | 'restart' | 'forceremove') => {
        if (batchBusy || selectedRowKeys.length === 0) return
        const ids = selectedRowKeys.map(String)
        setBatchBusy(true)
        setBusyMap((prev) => {
            const next = { ...prev }
            ids.forEach((id) => {
                next[id] = action
            })
            return next
        })
        const hide = message.loading(
            t('containers.batchExecuting', {
                defaultValue: '正在对 {{count}} 个容器执行操作...',
                count: ids.length,
            }),
            0
        )
        try {
            const results = await Promise.allSettled(
                ids.map((id) => API.dockerControlContainer(serverId, id, action))
            )
            const failedCount = results.filter((r) => r.status === 'rejected').length
            const okCount = results.length - failedCount
            if (failedCount === 0) {
                message.success(
                    t('containers.batchSuccess', {
                        defaultValue: '批量操作完成（成功 {{count}} 个）',
                        count: okCount,
                    })
                )
            } else {
                message.warning(
                    t('containers.batchPartial', {
                        defaultValue: '批量操作完成：成功 {{ok}} 个，失败 {{failed}} 个',
                        ok: okCount,
                        failed: failedCount,
                    })
                )
            }
            setSelectedRowKeys([])
            await fetchContainers(true)
            onMutate?.()
        } finally {
            hide()
            setBatchBusy(false)
            setBusyMap((prev) => {
                const next = { ...prev }
                ids.forEach((id) => delete next[id])
                return next
            })
        }
    }

    const openInspect = async (c: DockerContainerInfo) => {
        if (busyMap[c.id]) return
        setBusyMap((prev) => ({ ...prev, [c.id]: 'inspect' }))
        try {
            const json = await API.dockerInspectContainer(serverId, c.id)
            setInspectModal({
                open: true,
                title: t('containers.inspectTitle', {
                    defaultValue: '容器详情 (Inspect): {{name}}',
                    name: c.name || c.shortId,
                }),
                json,
            })
        } catch (err: any) {
            message.error(
                t('containers.inspectFail', {
                    defaultValue: '查看详情失败: {{error}}',
                    error: err.message || String(err),
                })
            )
        } finally {
            setBusyMap((prev) => {
                const next = { ...prev }
                delete next[c.id]
                return next
            })
        }
    }

    const filtered = useMemo(
        () =>
            containers.filter((c) => {
                if (filterState === 'running' && c.state !== 'running') return false
                if (filterState === 'stopped' && c.state === 'running') return false
                if (searchKw.trim()) {
                    const kw = searchKw.toLowerCase()
                    const matchName = c.name.toLowerCase().includes(kw)
                    const matchImg = c.image.toLowerCase().includes(kw)
                    const matchId = c.shortId.toLowerCase().includes(kw)
                    const matchPorts = (c.portStr || '').toLowerCase().includes(kw)
                    if (!matchName && !matchImg && !matchId && !matchPorts) return false
                }
                return true
            }),
        [containers, filterState, searchKw]
    )

    return {
        containers,
        filtered,
        loading,
        busyMap,
        selectedRowKeys,
        setSelectedRowKeys,
        batchBusy,
        autoRefreshMs,
        setAutoRefreshMs,
        filterState,
        setFilterState,
        searchKw,
        setSearchKw,
        page,
        setPage,
        pageSize,
        setPageSize,
        inspectModal,
        setInspectModal,
        fetchContainers,
        actionPendingLabel,
        handleControl,
        handleBatchAction,
        openInspect,
    }
}
