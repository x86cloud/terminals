import { useState, useCallback, useRef } from 'react'
import { protectDrafts } from '../DataTab/drafts'

export interface WorkspaceTabBase {
    key: string
    closable?: boolean
    refreshSeq?: number
}

export function useDbWorkspaceTabs<T extends WorkspaceTabBase>(scope: string, initialTabs: T[] = [], initialActiveKey = '') {
    const [tabs, setTabs] = useState<T[]>(initialTabs)
    const [activeTabKey, setActiveTabKey] = useState<string>(initialActiveKey)

    const current = useRef(tabs)
    current.current = tabs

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

    const forceCloseTabs = useCallback((keys: string[]) => {
        if (!keys.length) return
        const list = current.current
        const firstIdx = list.findIndex((item) => keys.includes(item.key))
        const kept = list.filter((item) => item.closable === false || !keys.includes(item.key))
        setTabs(kept)
        setActiveTabKey((curr) => {
            if (!keys.includes(curr)) return curr
            return kept[Math.max(0, Math.min(firstIdx, kept.length - 1))]?.key || ''
        })
    }, [])

    const refreshTabs = useCallback((keys: string[]) => {
        if (!keys.length) return
        setTabs((prev) =>
            prev.map((item) => (keys.includes(item.key) ? { ...item, refreshSeq: (item.refreshSeq || 0) + 1 } : item))
        )
    }, [])

    const close = useCallback(async (mode: 'one' | 'all' | 'left' | 'right' | 'others', key = '') => {
        const list = current.current
        const index = list.findIndex(item => item.key === key)
        if (mode !== 'all' && index < 0) return
        const keys = list.filter((item, i) => {
            if (item.closable === false) return false
            switch (mode) {
                case 'one': return i === index
                case 'left': return i < index
                case 'right': return i > index
                case 'others': return i !== index
                case 'all': return true
            }
        }).map(item => item.key)
        if (!keys.length || !await protectDrafts(scope, keys)) return
        const kept = current.current.filter(item => !keys.includes(item.key))
        setTabs(kept)
        setActiveTabKey(curr => {
            if (!keys.includes(curr)) return curr
            if (mode !== 'one' && key) return key
            return kept[Math.max(0, Math.min(index, kept.length - 1))]?.key || ''
        })
    }, [scope])
    const handleCloseTab = useCallback((key: string) => close('one', key), [close])
    const handleCloseAllTabs = useCallback(() => close('all'), [close])
    const handleCloseLeftTabs = useCallback((key: string) => close('left', key), [close])
    const handleCloseRightTabs = useCallback((key: string) => close('right', key), [close])
    const handleCloseOtherTabs = useCallback((key: string) => close('others', key), [close])

    return {
        tabs,
        setTabs,
        activeTabKey,
        setActiveTabKey,
        openOrActivateTab,
        forceCloseTabs,
        refreshTabs,
        handleCloseTab,
        handleCloseAllTabs,
        handleCloseLeftTabs,
        handleCloseRightTabs,
        handleCloseOtherTabs,
    }
}
