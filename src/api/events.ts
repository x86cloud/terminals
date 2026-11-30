import { listen, emit } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'

type AnyFn = (...args: any[]) => void

const subscribers = new Map<string, Set<AnyFn>>()
const boundUnsubscribers = new Map<string, () => void>()

export function subscribe(event: string, handler: AnyFn): () => void {
    let set = subscribers.get(event)
    if (!set) {
        set = new Set()
        subscribers.set(event, set)
    }
    set.add(handler)

    if (!boundUnsubscribers.has(event)) {
        let active = true
        let unlistenFn: (() => void) | null = null
        listen(event, (ev: any) => {
            if (!active) return
            const data = ev?.payload !== undefined ? ev.payload : ev
            subscribers.get(event)?.forEach((fn) => fn(data))
        })
            .then((unlisten) => {
                if (active) {
                    unlistenFn = unlisten
                } else {
                    unlisten()
                }
            })
            .catch(() => {})

        boundUnsubscribers.set(event, () => {
            active = false
            if (unlistenFn) unlistenFn()
        })
    }

    return () => {
        const s = subscribers.get(event)
        if (s) {
            s.delete(handler)
            if (s.size === 0) {
                subscribers.delete(event)
                const unsub = boundUnsubscribers.get(event)
                if (unsub) {
                    unsub()
                    boundUnsubscribers.delete(event)
                }
            }
        }
    }
}

export function emitEvent(event: string, ...args: any[]): void {
    subscribers.get(event)?.forEach((fn) => fn(...args))
    void emit(event, args.length === 1 ? args[0] : args).catch(() => {})
}

export async function emitGlobalEvent(event: string, payload?: any): Promise<void> {
    try {
        await emit(event, payload)
    } catch (e) {
        console.warn(`emitGlobalEvent(${event}) failed:`, e)
    }
}

let dropUnsubscriber: (() => void) | null = null

/** 注册系统级文件拖放 */
export function registerNativeFileDrop(
    handler: (paths: string[], details?: any) => void
): boolean {
    if (dropUnsubscriber) {
        dropUnsubscriber()
        dropUnsubscriber = null
    }
    const unsubEvent = subscribe('files:dropped', (payload: any) => {
        const files: string[] = Array.isArray(payload) ? payload : payload?.files || []
        if (!files || files.length === 0) return
        handler(files, payload?.details)
    })

    let unsubWindowDrop: (() => void) | null = null
    let active = true
    try {
        getCurrentWindow()
            .onDragDropEvent((event) => {
                if (!active) return
                if (event.payload.type === 'drop') {
                    const paths = event.payload.paths
                    if (paths && paths.length > 0) {
                        handler(paths)
                    }
                }
            })
            .then((unlisten) => {
                if (active) {
                    unsubWindowDrop = unlisten
                } else {
                    unlisten()
                }
            })
            .catch(() => {})
    } catch {}

    dropUnsubscriber = () => {
        active = false
        unsubEvent()
        if (unsubWindowDrop) unsubWindowDrop()
    }
    // Tauri 原生 dragDropEnabled 已关闭以解禁 DOM HTML5 拖拽，返回 false 启用应用内及文件面板的 HTML5 拖拽处理
    return false
}

export function unregisterNativeFileDrop(): void {
    if (dropUnsubscriber) {
        dropUnsubscriber()
        dropUnsubscriber = null
    }
}
