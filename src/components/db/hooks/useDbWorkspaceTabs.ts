import { useState, useCallback } from 'react'

export interface WorkspaceTabBase {
    key: string
    closable?: boolean
}

export function useDbWorkspaceTabs<T extends WorkspaceTabBase>(initialTabs: T[] = [], initialActiveKey = '') {
    const [tabs, setTabs] = useState<T[]>(initialTabs)
    const [activeTabKey, setActiveTabKey] = useState<string>(initialActiveKey)

    const openOrActivateTab = useCallback((tab: T, updateExisting?: (prev: T) => T) => {
        setTabs((prev) => {
            const idx = prev.findIndex((t) => t.key === tab.key)
            if (idx >= 0) {
                if (!updateExisting) return prev
                const next = [...prev]
                next[idx] = updateExisting(prev[idx])
                return next
            }
            return [...prev, tab]
        })
        setActiveTabKey(tab.key)
    }, [])

    const handleCloseTab = useCallback(
        (targetKey: string) => {
            setTabs((prev) => {
                const idx = prev.findIndex((t) => t.key === targetKey)
                if (idx === -1) return prev
                if (prev[idx].closable === false) return prev

                const next = prev.filter((t) => t.key !== targetKey)
                setActiveTabKey((currActive) => {
                    if (currActive !== targetKey) return currActive
                    if (next.length === 0) return ''
                    const fallback = next[Math.min(idx, next.length - 1)]
                    return fallback.key
                })
                return next
            })
        },
        []
    )

    const handleCloseAllTabs = useCallback(() => {
        setTabs((prev) => {
            const kept = prev.filter((t) => t.closable === false)
            setActiveTabKey((curr) => {
                if (kept.some((t) => t.key === curr)) return curr
                return kept[0]?.key || ''
            })
            return kept
        })
    }, [])

    const handleCloseLeftTabs = useCallback((targetKey: string) => {
        setTabs((prev) => {
            const idx = prev.findIndex((t) => t.key === targetKey)
            if (idx <= 0) return prev
            const next = prev.filter((t, i) => i >= idx || t.closable === false)
            setActiveTabKey((curr) => (next.some((t) => t.key === curr) ? curr : targetKey))
            return next
        })
    }, [])

    const handleCloseRightTabs = useCallback((targetKey: string) => {
        setTabs((prev) => {
            const idx = prev.findIndex((t) => t.key === targetKey)
            if (idx === -1 || idx >= prev.length - 1) return prev
            const next = prev.filter((t, i) => i <= idx || t.closable === false)
            setActiveTabKey((curr) => (next.some((t) => t.key === curr) ? curr : targetKey))
            return next
        })
    }, [])

    const handleCloseOtherTabs = useCallback((targetKey: string) => {
        setTabs((prev) => {
            const next = prev.filter((t) => t.key === targetKey || t.closable === false)
            setActiveTabKey(targetKey)
            return next
        })
    }, [])

    return {
        tabs,
        setTabs,
        activeTabKey,
        setActiveTabKey,
        openOrActivateTab,
        handleCloseTab,
        handleCloseAllTabs,
        handleCloseLeftTabs,
        handleCloseRightTabs,
        handleCloseOtherTabs,
    }
}
