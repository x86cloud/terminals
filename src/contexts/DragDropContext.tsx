import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

export interface DropTargetInfo {
    sessionId?: string
    path?: string
    element: HTMLElement
}

export interface DragDropContextValue {
    activeTarget: DropTargetInfo | null
    isTargetActive: (sessionId?: string) => boolean
    clearActiveTarget: () => void
}

const DragDropContext = createContext<DragDropContextValue>({
    activeTarget: null,
    isTargetActive: () => false,
    clearActiveTarget: () => {},
})

export const DragDropProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [activeTarget, setActiveTarget] = useState<DropTargetInfo | null>(null)
    const activeTargetRef = useRef<DropTargetInfo | null>(null)
    activeTargetRef.current = activeTarget

    const clearActiveTarget = useCallback(() => {
        if (activeTargetRef.current !== null) {
            setActiveTarget(null)
        }
    }, [])

    useEffect(() => {
        let rafId = 0
        let lastX = 0
        let lastY = 0

        const runHitTest = () => {
            rafId = 0
            const hoveredEl = document.elementFromPoint(lastX, lastY)
            const dropContainer = hoveredEl?.closest<HTMLElement>('[data-file-drop-target="true"]')

            if (dropContainer) {
                const sessionId = dropContainer.dataset.sessionId || dropContainer.dataset.session
                const path = dropContainer.dataset.path

                const current = activeTargetRef.current
                if (!current || current.element !== dropContainer || current.sessionId !== sessionId) {
                    setActiveTarget({
                        sessionId,
                        path,
                        element: dropContainer,
                    })
                }
            } else if (activeTargetRef.current !== null) {
                setActiveTarget(null)
            }
        }

        const handleDragOver = (e: DragEvent) => {
            const types = e.dataTransfer?.types
            const isFileDrag = types ? Array.from(types).includes('Files') : false
            if (!isFileDrag) return

            lastX = e.clientX
            lastY = e.clientY
            if (!rafId) {
                rafId = requestAnimationFrame(runHitTest)
            }
        }

        const handleDragLeave = (e: DragEvent) => {
            const { clientX, clientY } = e
            const { innerWidth, innerHeight } = window
            if (clientX <= 0 || clientY <= 0 || clientX >= innerWidth || clientY >= innerHeight || !e.relatedTarget) {
                clearActiveTarget()
            }
        }

        const handleDropOrEnd = () => {
            if (rafId) {
                cancelAnimationFrame(rafId)
                rafId = 0
            }
            clearActiveTarget()
        }

        window.addEventListener('dragover', handleDragOver, { capture: true })
        window.addEventListener('dragleave', handleDragLeave, { capture: true })
        window.addEventListener('drop', handleDropOrEnd, { capture: true })
        window.addEventListener('dragend', handleDropOrEnd, { capture: true })

        return () => {
            if (rafId) cancelAnimationFrame(rafId)
            window.removeEventListener('dragover', handleDragOver, { capture: true })
            window.removeEventListener('dragleave', handleDragLeave, { capture: true })
            window.removeEventListener('drop', handleDropOrEnd, { capture: true })
            window.removeEventListener('dragend', handleDropOrEnd, { capture: true })
        }
    }, [clearActiveTarget])

    const isTargetActive = useCallback(
        (sessionId?: string) => {
            if (!activeTarget) return false
            if (!sessionId) return true
            return activeTarget.sessionId === sessionId
        },
        [activeTarget]
    )

    const contextValue = useMemo(
        () => ({ activeTarget, isTargetActive, clearActiveTarget }),
        [activeTarget, isTargetActive, clearActiveTarget]
    )

    return (
        <DragDropContext.Provider value={contextValue}>
            {children}
        </DragDropContext.Provider>
    )
}

/** 获取特定会话的拖放激活状态 */
export function useFileDropActive(sessionId?: string): boolean {
    const { isTargetActive } = useContext(DragDropContext)
    return isTargetActive(sessionId)
}

export function useDragDrop(): DragDropContextValue {
    return useContext(DragDropContext)
}
