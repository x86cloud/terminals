import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, XCircle, AlertTriangle, Info, Loader2 } from 'lucide-react'
import s from './Toast.module.less'

export type ToastType = 'success' | 'error' | 'warning' | 'info' | 'loading'

export interface ToastItem {
    id: string
    type: ToastType
    content: React.ReactNode
    duration: number
}

type Listener = (items: ToastItem[]) => void

let items: ToastItem[] = []
const listeners = new Set<Listener>()
const timers = new Map<string, number>()
let seed = 0

function emit() {
    const snapshot = [...items]
    listeners.forEach((fn) => fn(snapshot))
}

function removeToast(id: string) {
    const timer = timers.get(id)
    if (timer) {
        window.clearTimeout(timer)
        timers.delete(id)
    }
    items = items.filter((item) => item.id !== id)
    emit()
}

function addToast(type: ToastType, content: React.ReactNode, duration = type === 'loading' ? 0 : 2800): () => void {
    const id = `toast-${++seed}`
    items = [...items, { id, type, content, duration }]
    emit()

    if (duration > 0) {
        const timer = window.setTimeout(() => removeToast(id), duration)
        timers.set(id, timer)
    }
    return () => removeToast(id)
}

export const toast = {
    success: (content: React.ReactNode, duration?: number) => addToast('success', content, duration ?? 2600),
    error: (content: React.ReactNode, duration?: number) => addToast('error', content, duration ?? 3600),
    warning: (content: React.ReactNode, duration?: number) => addToast('warning', content, duration ?? 3200),
    info: (content: React.ReactNode, duration?: number) => addToast('info', content, duration ?? 2800),
    loading: (content: React.ReactNode, duration = 0) => addToast('loading', content, duration),
    dismiss: (id?: string) => {
        if (id) removeToast(id)
        else {
            timers.forEach((t) => window.clearTimeout(t))
            timers.clear()
            items = []
            emit()
        }
    },
}

const iconMap: Record<ToastType, React.ReactNode> = {
    success: <CheckCircle2 size={15} />,
    error: <XCircle size={15} />,
    warning: <AlertTriangle size={15} />,
    info: <Info size={15} />,
    loading: <Loader2 size={15} className={s.spin} />,
}

export function ToastContainer() {
    const [list, setList] = useState<ToastItem[]>(items)

    useEffect(() => {
        listeners.add(setList)
        return () => {
            listeners.delete(setList)
        }
    }, [])

    if (list.length === 0 || typeof document === 'undefined') return null

    return createPortal(
        <div className={s.container} role="status" aria-live="polite">
            {list.map((item) => (
                <div key={item.id} className={s.item}>
                    <span className={`${s.icon} ${s[item.type]}`}>{iconMap[item.type]}</span>
                    <span>{item.content}</span>
                </div>
            ))}
        </div>,
        document.body,
    )
}
