import { useEffect, useState, type RefObject } from 'react'

/**
 * Dynamically calculates Ant Design Table `scroll.y` from the wrapper's
 * available height minus vertical padding, table header, and pagination,
 * preventing double vertical scrollbars inside flex/modal containers.
 */
export function useTableScrollY(
    containerRef: RefObject<HTMLDivElement | null>,
    dep?: unknown,
    minHeight = 160,
): number {
    const [scrollY, setScrollY] = useState(300)

    useEffect(() => {
        const el = containerRef.current
        if (!el) return

        const compute = () => {
            if (el.clientHeight <= 0) return
            const style = getComputedStyle(el)
            const paddingY =
                (parseFloat(style.paddingTop) || 0) +
                (parseFloat(style.paddingBottom) || 0)

            const thead = el.querySelector<HTMLElement>('.ant-table-thead')
            const theadHeight = thead ? thead.offsetHeight : 39

            const pagination = el.querySelector<HTMLElement>('.ant-table-pagination')
            let paginationHeight = 0
            if (pagination) {
                const pStyle = getComputedStyle(pagination)
                paginationHeight =
                    pagination.offsetHeight +
                    (parseFloat(pStyle.marginTop) || 0) +
                    (parseFloat(pStyle.marginBottom) || 0)
            } else {
                // Reserve space for pagination before rows render
                paginationHeight = 48
            }

            const available = Math.floor(
                el.clientHeight - paddingY - theadHeight - paginationHeight - 4,
            )
            setScrollY(Math.max(minHeight, available))
        }

        compute()
        const observer = new ResizeObserver(compute)
        observer.observe(el)
        return () => observer.disconnect()
    }, [containerRef, dep, minHeight])

    return scrollY
}
