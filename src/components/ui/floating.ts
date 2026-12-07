export type FloatingPlacement =
    | 'top'
    | 'top-start'
    | 'top-end'
    | 'bottom'
    | 'bottom-start'
    | 'bottom-end'
    | 'left'
    | 'right'

export interface FloatingCoords {
    top: number
    left: number
    placement: FloatingPlacement
}

/**
 * Computes viewport-safe fixed coordinates for a floating element relative to a trigger rect.
 */
export function computeFloatingPosition(
    triggerRect: DOMRect,
    floatingRect: DOMRect,
    preferred: FloatingPlacement = 'bottom-start',
    offset = 6,
    margin = 8,
): FloatingCoords {
    const vw = window.innerWidth
    const vh = window.innerHeight

    const tryPos = (p: FloatingPlacement): { top: number; left: number } => {
        switch (p) {
            case 'top':
                return {
                    top: triggerRect.top - floatingRect.height - offset,
                    left: triggerRect.left + (triggerRect.width - floatingRect.width) / 2,
                }
            case 'top-start':
                return {
                    top: triggerRect.top - floatingRect.height - offset,
                    left: triggerRect.left,
                }
            case 'top-end':
                return {
                    top: triggerRect.top - floatingRect.height - offset,
                    left: triggerRect.right - floatingRect.width,
                }
            case 'bottom':
                return {
                    top: triggerRect.bottom + offset,
                    left: triggerRect.left + (triggerRect.width - floatingRect.width) / 2,
                }
            case 'bottom-start':
                return {
                    top: triggerRect.bottom + offset,
                    left: triggerRect.left,
                }
            case 'bottom-end':
                return {
                    top: triggerRect.bottom + offset,
                    left: triggerRect.right - floatingRect.width,
                }
            case 'left':
                return {
                    top: triggerRect.top + (triggerRect.height - floatingRect.height) / 2,
                    left: triggerRect.left - floatingRect.width - offset,
                }
            case 'right':
                return {
                    top: triggerRect.top + (triggerRect.height - floatingRect.height) / 2,
                    left: triggerRect.right + offset,
                }
        }
    }

    const flipMap: Record<FloatingPlacement, FloatingPlacement> = {
        top: 'bottom',
        'top-start': 'bottom-start',
        'top-end': 'bottom-end',
        bottom: 'top',
        'bottom-start': 'top-start',
        'bottom-end': 'top-end',
        left: 'right',
        right: 'left',
    }

    let placement = preferred
    let coords = tryPos(placement)

    const overflows =
        (placement.startsWith('bottom') && coords.top + floatingRect.height > vh - margin) ||
        (placement.startsWith('top') && coords.top < margin) ||
        (placement === 'right' && coords.left + floatingRect.width > vw - margin) ||
        (placement === 'left' && coords.left < margin)

    if (overflows) {
        const flipped = flipMap[placement]
        const flippedCoords = tryPos(flipped)
        const flippedFits =
            flippedCoords.top >= margin &&
            flippedCoords.top + floatingRect.height <= vh - margin &&
            flippedCoords.left >= margin &&
            flippedCoords.left + floatingRect.width <= vw - margin
        if (flippedFits || (flipped.startsWith('top') && flippedCoords.top >= margin)) {
            placement = flipped
            coords = flippedCoords
        }
    }

    const left = Math.max(margin, Math.min(coords.left, vw - floatingRect.width - margin))
    const top = Math.max(margin, Math.min(coords.top, vh - floatingRect.height - margin))
    return { top, left, placement }
}
