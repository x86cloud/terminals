import { useEffect, useRef, useState } from 'react'
import { errorMessage } from '@/utils'

export function metric(value: unknown) {
    if (value == null || String(value).trim() === '') return null
    const n = Number(value)
    return Number.isFinite(n) ? n : null
}

type Counters = {
    count: number | null
    connections: number | null
    slow?: number | null
    hit: number | null
    reset?: string
    uptime?: number | null
}
export type Point = Counters & { time: number; gap: boolean; rate: number | null; added: number | null }

export function sample(history: Point[], next: Counters, time: number, interval: number, pause: boolean) {
    const prev = history[history.length - 1]
    const seconds = prev ? (time - prev.time) / 1000 : 0
    const gap = pause || !prev || seconds <= 0 || (interval > 0 && seconds > interval * 2.2)
        || prev.reset !== next.reset || (next.uptime != null && prev.uptime != null && prev.uptime > next.uptime)
    const delta = (a?: number | null, b?: number | null) => gap || a == null || b == null || b < a ? null : b - a
    const count = delta(prev?.count, next.count)
    const point = { ...next, time, gap, rate: count == null ? null : count / seconds, added: delta(prev?.slow, next.slow) }
    return [...history.slice(-59), point]
}

// One instance per pinned dashboard. Switching workspace tabs changes detail demand only.
export function useDbMonitor<S, D>(options: {
    target: string
    connected: boolean
    active: boolean
    visible: boolean
    interval: number
    core: (light: boolean) => Promise<S>
    counters: (status: S) => Counters
    details: () => Promise<D>
}) {
    const { target, connected, active, visible, interval } = options
    const config = useRef(options)
    config.current = options
    const [history, setHistory] = useState<Point[]>([])
    const [status, setStatus] = useState<S>()
    const [details, setDetails] = useState<D>()
    const [error, setError] = useState('')
    const [detailError, setDetailError] = useState('')
    const [busy, setBusy] = useState(false)
    const run = useRef<() => void>(() => {})
    const pending = useRef<Promise<void> | null>(null)
    const gap = useRef(true)
    const enabled = connected && active

    useEffect(() => {
        gap.current = true
        setHistory([])
        setDetails(undefined)
        setStatus(undefined)
        setError('')
        setDetailError('')
    }, [target, connected])

    useEffect(() => {
        if (!enabled) {
            gap.current = true
            setBusy(false)
            return
        }
        let disposed = false
        let timer: ReturnType<typeof setTimeout>
        const tick = async () => {
            if (disposed || pending.current) return
            clearTimeout(timer)
            const cfg = config.current
            setBusy(true)
            const readCore = async () => {
                try {
                    const result = await cfg.core(!cfg.visible)
                    if (disposed) return
                    const counters = cfg.counters(result)
                    const now = Date.now()
                    const paused = gap.current
                    setHistory(old => sample(old, counters, now, interval, paused))
                    gap.current = false
                    setStatus(result)
                    setError('')
                } catch (e) {
                    if (disposed) return
                    gap.current = true
                    setError(errorMessage(e))
                    setStatus(undefined)
                }
            }
            const readDetails = async () => {
                if (!cfg.visible) return
                try {
                    const result = await cfg.details()
                    if (!disposed) { setDetails(result); setDetailError('') }
                } catch (e) {
                    if (!disposed) { setDetails(undefined); setDetailError(errorMessage(e)) }
                }
            }
            pending.current = Promise.all([readCore(), readDetails()]).then(() => {})
            await pending.current
            pending.current = null
            if (disposed) return
            setBusy(false)
            if (interval) timer = setTimeout(tick, interval * 1000)
        }
        run.current = tick
        // An old connection may still be draining its request. Never start a second loop.
        const start = () => {
            if (disposed) return
            setBusy(false)
            if (visible) void tick()
            else if (interval) timer = setTimeout(tick, interval * 1000)
        }
        void Promise.resolve(pending.current).then(start)
        return () => {
            run.current = () => {}
            disposed = true
            clearTimeout(timer)
        }
    }, [enabled, target, visible, interval])
    return { history, status, details, error, detailError, busy, refresh: () => run.current() }
}
