import React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Select } from './Select'
import s from './Navigation.module.less'

export interface PaginationProps {
    current: number
    pageSize: number
    total: number
    pageSizeOptions?: number[]
    showSizeChanger?: boolean
    showTotal?: (total: number) => React.ReactNode
    onChange: (page: number, pageSize: number) => void
    className?: string
}

export function Pagination({
    current,
    pageSize,
    total,
    pageSizeOptions = [10, 20, 50, 100],
    showSizeChanger = false,
    showTotal,
    onChange,
    className,
}: PaginationProps) {
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    if (total === 0) return null

    const pages: Array<number | 'ellipsis-l' | 'ellipsis-r'> = []
    if (totalPages <= 7) {
        for (let i = 1; i <= totalPages; i++) pages.push(i)
    } else {
        pages.push(1)
        if (current > 3) pages.push('ellipsis-l')
        const start = Math.max(2, current - 1)
        const end = Math.min(totalPages - 1, current + 1)
        for (let i = start; i <= end; i++) pages.push(i)
        if (current < totalPages - 2) pages.push('ellipsis-r')
        pages.push(totalPages)
    }

    return (
        <div className={`${s.pagination} ${className || ''}`}>
            {showTotal && <span>{showTotal(total)}</span>}
            <div className={s.pageList}>
                <button
                    type="button"
                    className={s.pageBtn}
                    disabled={current <= 1}
                    onClick={() => onChange(current - 1, pageSize)}
                    aria-label="Previous page"
                >
                    <ChevronLeft size={13} />
                </button>
                {pages.map((p) =>
                    typeof p === 'string' ? (
                        <span key={p} style={{ padding: '0 4px' }}>
                            ...
                        </span>
                    ) : (
                        <button
                            key={p}
                            type="button"
                            className={`${s.pageBtn} ${p === current ? s.active : ''}`}
                            onClick={() => onChange(p, pageSize)}
                        >
                            {p}
                        </button>
                    ),
                )}
                <button
                    type="button"
                    className={s.pageBtn}
                    disabled={current >= totalPages}
                    onClick={() => onChange(current + 1, pageSize)}
                    aria-label="Next page"
                >
                    <ChevronRight size={13} />
                </button>
            </div>
            {showSizeChanger && (
                <Select
                    size="sm"
                    value={pageSize}
                    options={pageSizeOptions.map((n) => ({ label: `${n} 条/页`, value: n }))}
                    onValueChange={(nextSize: number) => onChange(1, nextSize)}
                    style={{ width: 96 }}
                />
            )}
        </div>
    )
}
