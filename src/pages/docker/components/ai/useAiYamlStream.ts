import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribe } from '@/api'

interface UseAiYamlStreamOptions {
    open: boolean
    hasCustomYaml: boolean
    streamEvent: string
    extractName: (payload: Record<string, any>) => string | undefined
    cancelRequest: (reqId: string) => Promise<unknown>
    onBeginGenerate: () => boolean
    onStreamUpdate: (yaml: string, name?: string, canAutoRename?: boolean) => void
    onGeneratingChange?: (generating: boolean) => void
}

export function useAiYamlStream({
    open,
    hasCustomYaml,
    streamEvent,
    extractName,
    cancelRequest,
    onBeginGenerate,
    onStreamUpdate,
    onGeneratingChange,
}: UseAiYamlStreamOptions) {
    const [mode, setMode] = useState<'create' | 'modify'>(hasCustomYaml ? 'modify' : 'create')
    const [generating, setGenerating] = useState(false)

    const activeReqIdRef = useRef<string | null>(null)
    const canAutoRenameRef = useRef(false)
    const pendingFrameRef = useRef<{ yaml: string; name?: string; canAutoRename: boolean } | null>(null)
    const rafRef = useRef<number | null>(null)

    const onStreamUpdateRef = useRef(onStreamUpdate)
    onStreamUpdateRef.current = onStreamUpdate
    const extractNameRef = useRef(extractName)
    extractNameRef.current = extractName
    const cancelRequestRef = useRef(cancelRequest)
    cancelRequestRef.current = cancelRequest

    const cancelPendingRaf = useCallback(() => {
        if (rafRef.current !== null) {
            cancelAnimationFrame(rafRef.current)
            rafRef.current = null
        }
        pendingFrameRef.current = null
    }, [])

    useEffect(() => {
        onGeneratingChange?.(generating)
    }, [generating, onGeneratingChange])

    useEffect(() => {
        if (open) {
            setMode(hasCustomYaml ? 'modify' : 'create')
        }
    }, [open, hasCustomYaml])

    useEffect(() => {
        return subscribe(streamEvent, (payload: Record<string, any> | undefined) => {
            if (!payload || !activeReqIdRef.current) return
            if (payload.requestId !== activeReqIdRef.current) return
            if (typeof payload.yaml !== 'string') return

            pendingFrameRef.current = {
                yaml: payload.yaml,
                name: extractNameRef.current(payload),
                canAutoRename: canAutoRenameRef.current,
            }
            if (rafRef.current === null) {
                rafRef.current = requestAnimationFrame(() => {
                    rafRef.current = null
                    const next = pendingFrameRef.current
                    if (!next) return
                    pendingFrameRef.current = null
                    onStreamUpdateRef.current(next.yaml, next.name, next.canAutoRename)
                })
            }
        })
    }, [streamEvent])

    useEffect(() => {
        if (!open && activeReqIdRef.current) {
            const rid = activeReqIdRef.current
            activeReqIdRef.current = null
            cancelPendingRaf()
            void cancelRequestRef.current(rid).catch(() => {})
            setGenerating(false)
        }
    }, [open, cancelPendingRaf])

    useEffect(() => {
        return () => {
            cancelPendingRaf()
            if (activeReqIdRef.current) {
                const rid = activeReqIdRef.current
                activeReqIdRef.current = null
                void cancelRequestRef.current(rid).catch(() => {})
            }
        }
    }, [cancelPendingRaf])

    const stopGeneration = useCallback(async (onStopped?: () => void) => {
        const rid = activeReqIdRef.current
        if (!rid) return
        activeReqIdRef.current = null
        cancelPendingRaf()
        setGenerating(false)
        try {
            await cancelRequestRef.current(rid)
        } catch {
            // ignore
        }
        onStopped?.()
    }, [cancelPendingRaf])

    const startGeneration = useCallback(async (
        runFn: (reqId: string, currentMode: 'create' | 'modify') => Promise<{ yamlContent: string; name?: string }>,
        onSuccess?: () => void,
        onError?: (msg: string) => void
    ) => {
        if (generating) return
        const canAutoRename = onBeginGenerate()
        canAutoRenameRef.current = mode === 'create' && canAutoRename

        const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        activeReqIdRef.current = reqId
        setGenerating(true)

        try {
            const result = await runFn(reqId, mode)
            if (activeReqIdRef.current === reqId) {
                cancelPendingRaf()
                onStreamUpdateRef.current(result.yamlContent, result.name, canAutoRenameRef.current)
                onSuccess?.()
            }
        } catch (err: any) {
            const msg = err?.message || String(err)
            if (activeReqIdRef.current === reqId && !msg.includes('停止') && !msg.includes('取消')) {
                onError?.(msg)
            }
        } finally {
            if (activeReqIdRef.current === reqId) {
                activeReqIdRef.current = null
            }
            setGenerating(false)
        }
    }, [generating, mode, onBeginGenerate, cancelPendingRaf])

    return {
        mode,
        setMode,
        generating,
        startGeneration,
        stopGeneration,
    }
}
