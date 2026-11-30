import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { App } from 'antd'
import { useTranslation } from 'react-i18next'
import { API, subscribe } from '@/api'
import type { K8sOrchestrationRecord } from '@/types'

interface UseK8sOrchestrationsOptions {
    serverId: string
    active: boolean
    refreshSignal: number
}

export function useK8sOrchestrations({
    serverId,
    active,
    refreshSignal,
}: UseK8sOrchestrationsOptions) {
    const { t } = useTranslation(['k8s', 'common'])
    const { message } = App.useApp()

    const [records, setRecords] = useState<K8sOrchestrationRecord[]>([])
    const [loading, setLoading] = useState(false)
    const [searchKw, setSearchKw] = useState('')
    const [statusFilter, setStatusFilter] = useState<'all' | 'deployed' | 'not_deployed'>('all')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(10)
    const [deployingId, setDeployingId] = useState<string | null>(null)

    const reqSeqRef = useRef(0)
    const activeRef = useRef(active)
    activeRef.current = active
    const dirtyRef = useRef(false)

    const fetchRecords = useCallback(async () => {
        if (!serverId) return
        const seq = ++reqSeqRef.current
        setLoading(true)
        try {
            const list = await API.k8sListOrchestrationRecords(serverId)
            if (seq !== reqSeqRef.current) return
            setRecords(list)
        } catch (err: any) {
            if (seq !== reqSeqRef.current) return
            message.error(t('k8s:yaml.fetchFail', { error: err.message || String(err) }))
        } finally {
            if (seq === reqSeqRef.current) {
                setLoading(false)
            }
        }
    }, [serverId, message, t])

    useEffect(() => {
        void fetchRecords()
    }, [fetchRecords])

    useEffect(() => {
        if (refreshSignal > 0) {
            void fetchRecords()
        }
    }, [refreshSignal, fetchRecords])

    useEffect(() => {
        if (active && dirtyRef.current) {
            dirtyRef.current = false
            void fetchRecords()
        }
    }, [active, fetchRecords])

    useEffect(() => {
        return subscribe('k8s:mutate', (payload: { serverId?: string } | undefined) => {
            if (!payload?.serverId || payload.serverId === serverId) {
                if (!activeRef.current) {
                    dirtyRef.current = true
                    return
                }
                void fetchRecords()
            }
        })
    }, [serverId, fetchRecords])

    const handleRowDeploy = async (rec: K8sOrchestrationRecord) => {
        setDeployingId(rec.id)
        try {
            const results = await API.k8sApplyOrchestration(serverId, rec)
            const failures = results?.filter((r) => r.action === 'failed') || []
            const successes = results?.filter((r) => r.action !== 'failed') || []

            if (failures.length === 0) {
                message.success(
                    t('k8s:yaml.deploySyncSuccess', { name: rec.name, count: successes.length })
                )
            } else if (successes.length === 0) {
                const detail = failures
                    .map((r) => `${r.kind}/${r.name || t('common:unknown')}: ${r.message}`)
                    .join('; ')
                message.error(t('k8s:yaml.deploySyncFail', { detail }), 6)
            } else {
                message.warning(
                    t('k8s:yaml.deploySyncPartial', {
                        name: rec.name,
                        successCount: successes.length,
                        failCount: failures.length,
                    })
                )
            }
            await fetchRecords()
        } catch (err: any) {
            message.error(t('k8s:yaml.deployEx', { error: err.message || String(err) }))
        } finally {
            setDeployingId(null)
        }
    }

    const handleDeleteRecordOnly = async (rec: K8sOrchestrationRecord) => {
        try {
            await API.k8sDeleteOrchestrationRecordOnly(rec.id)
            message.success(t('k8s:yaml.deleteLocalSuccess', { name: rec.name }))
            await fetchRecords()
        } catch (err: any) {
            message.error(t('k8s:yaml.deleteLocalFail', { error: err.message || String(err) }))
        }
    }

    const filteredRecords = useMemo(() => {
        return records.filter((r) => {
            if (statusFilter !== 'all' && r.status !== statusFilter) {
                return false
            }
            if (!searchKw.trim()) return true
            const kw = searchKw.toLowerCase()
            if (r.name.toLowerCase().includes(kw)) return true
            if (r.namespace.toLowerCase().includes(kw)) return true
            if (r.resourcesSummary?.toLowerCase().includes(kw)) return true
            if (
                r.resources?.some(
                    (res) =>
                        res.name.toLowerCase().includes(kw) || res.kind.toLowerCase().includes(kw)
                )
            ) {
                return true
            }
            return false
        })
    }, [records, statusFilter, searchKw])

    return {
        records,
        filteredRecords,
        loading,
        searchKw,
        setSearchKw,
        statusFilter,
        setStatusFilter,
        page,
        setPage,
        pageSize,
        setPageSize,
        deployingId,
        fetchRecords,
        handleRowDeploy,
        handleDeleteRecordOnly,
    }
}
