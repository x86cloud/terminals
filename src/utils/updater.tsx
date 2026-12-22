import { useEffect, useSyncExternalStore } from 'react'
import { toast } from '@/components/ui'
import i18n from '@/i18n'
import { API } from '@/api'
import type { UpdateCheckResult } from '@/types'

export const PROJECT_URL = 'https://github.com/x86cloud/terminals'
const errors = ['timeout', 'network', 'rateLimit', 'service', 'unavailable', 'invalidResponse', 'noRelease'] as const
type Failure = typeof errors[number]
type UpdateState =
    | { status: 'idle' | 'checking' }
    | { status: 'failed', error: Failure }
    | { status: 'done', result: UpdateCheckResult }

// Shared by the startup timer and the About tab, including across tab remounts.
let state: UpdateState = { status: 'idle' }
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
}

function publish(next: UpdateState) {
    state = next
    listeners.forEach(listener => listener())
}

export function useUpdateState() {
    return useSyncExternalStore(subscribe, () => state)
}

export async function checkUpdates(background = false) {
    if (state.status === 'checking' || (background && state.status !== 'idle')) return
    publish({ status: 'checking' })
    let result: UpdateCheckResult
    try {
        result = await API.checkForUpdates()
        if (!result?.latestVersion || !result.currentVersion || typeof result.hasUpdate !== 'boolean') {
            throw new Error('invalidResponse')
        }
    } catch (err) {
        const code = err instanceof Error ? err.message : String(err)
        publish({ status: 'failed', error: errors.find(key => key === code) ?? 'service' })
        return
    }
    publish({ status: 'done', result })
    if (background && result.hasUpdate && listeners.size === 0) {
        toast.info(
            <a href={result.releaseUrl} style={{ color: 'inherit', textDecoration: 'underline' }}
                onClick={event => {
                    event.preventDefault()
                    void API.openBrowser(result.releaseUrl)
                }}>
                {i18n.t('settings:about.newVersionFound', { version: result.latestVersion })}
            </a>,
            8000,
        )
    }
}

export function useStartupUpdateCheck(enabled: boolean, delayMs = 2500) {
    useEffect(() => {
        if (!enabled) return
        const timer = setTimeout(() => void checkUpdates(true), delayMs)
        return () => clearTimeout(timer)
    }, [enabled, delayMs])
}
