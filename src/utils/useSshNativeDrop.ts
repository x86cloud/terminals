import { useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { API, registerNativeFileDrop, unregisterNativeFileDrop } from '@/api'
import type { ConfirmState } from '@/components/Modal'
import type { UploadEstimate } from '@/types'
import { errorMessage, formatSize } from '@/utils'

export interface SpaceCheckOptions {
    estimateFn: () => Promise<UploadEstimate>
    runUpload: () => Promise<void> | void
    setConfirm: (state: ConfirmState) => void
    emptyConfirm: ConfirmState
    t: TFunction<any, any>
    titleKey?: string
    messageKey?: string
    confirmTextKey?: string
}

export async function confirmUploadWithSpaceCheck({
    estimateFn,
    runUpload,
    setConfirm,
    emptyConfirm,
    t,
    titleKey = 'common:insufficientStorageTitle',
    messageKey = 'common:insufficientStorageMsg',
    confirmTextKey = 'common:confirmUpload',
}: SpaceCheckOptions): Promise<void> {
    try {
        const est = await estimateFn()
        if (est.isInsufficient) {
            setConfirm({
                open: true,
                title: t(titleKey, '远端存储空间不足'),
                danger: true,
                message: t(
                    messageKey,
                    '上传大小 ({{totalSize}}) 超过远端剩余可用空间 ({{remoteFree}})，是否继续上传？',
                    {
                        totalSize: formatSize(est.totalSize),
                        remoteFree: formatSize(est.remoteFree),
                    }
                ),
                confirmText: t(confirmTextKey, '确认上传'),
                cancelText: t('common:cancel', '取消'),
                onConfirm: async () => {
                    setConfirm(emptyConfirm)
                    await runUpload()
                },
            })
            return
        }
    } catch {
        // 磁盘空间预估失败时不阻塞正常上传
    }
    await runUpload()
}

export interface UseSshNativeDropOptions {
    enabled?: boolean
    resolveTarget: (details?: any) => { sessionId: string | null; remoteDir: string }
    setConfirm: (state: ConfirmState) => void
    emptyConfirm: ConfirmState
    t: TFunction<any, any>
    onMissingSession?: () => void
    onError: (msg: string) => void
}

export function useSshNativeDrop({
    enabled = true,
    resolveTarget,
    setConfirm,
    emptyConfirm,
    t,
    onMissingSession,
    onError,
}: UseSshNativeDropOptions): boolean {
    const [nativeDrop, setNativeDrop] = useState(false)
    const resolveTargetRef = useRef(resolveTarget)
    resolveTargetRef.current = resolveTarget
    const onMissingSessionRef = useRef(onMissingSession)
    onMissingSessionRef.current = onMissingSession
    const onErrorRef = useRef(onError)
    onErrorRef.current = onError
    const tRef = useRef(t)
    tRef.current = t

    useEffect(() => {
        if (!enabled) return
        const ok = registerNativeFileDrop((paths, details) => {
            const { sessionId, remoteDir } = resolveTargetRef.current(details)
            if (!sessionId) {
                onMissingSessionRef.current?.()
                return
            }
            const doUpload = () => {
                API.uploadPaths(sessionId, remoteDir, paths).catch((err) =>
                    onErrorRef.current(errorMessage(err))
                )
            }
            void confirmUploadWithSpaceCheck({
                estimateFn: () => API.estimateUpload(sessionId, remoteDir, paths),
                runUpload: doUpload,
                setConfirm,
                emptyConfirm,
                t: tRef.current,
            })
        })
        setNativeDrop(ok)
        return () => {
            unregisterNativeFileDrop()
        }
    }, [enabled, setConfirm, emptyConfirm])

    return nativeDrop
}
