import React, { useRef, useState, useEffect, useLayoutEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import s from './ResizableTable.module.less'

export interface ColDef {
    key: string
    label: React.ReactNode
    width?: number
    minWidth?: number
    maxWidth?: number
    resizable?: boolean
    autoExpand?: boolean // 是否参与未占满 100% 时的自动等额放大，默认为 true（排除特殊固定列）
    align?: 'left' | 'center' | 'right'
    isRowNumber?: boolean
    sort?: 'ascending' | 'descending'
    isPk?: boolean
    isFk?: boolean
    hasFilter?: boolean
}

interface Props {
    cols: ColDef[]
    data?: any[]
    rows?: any[]
    onColResize?: (key: string, newWidth: number) => void
    children: React.ReactNode // <tbody> content
    extraHead?: React.ReactNode // extra content before <tbody>, e.g. new-row rows
    defaultMinWidth?: number
    defaultMaxWidth?: number
    className?: string
    wrapperClassName?: string
    style?: React.CSSProperties
    fillContainer?: boolean // 未占满 100% 时是否平均扩大各数据列铺满容器，默认为 true
}

const DEFAULT_GLOBAL_MIN_W = 70
const DEFAULT_GLOBAL_MAX_W = 450
const CELL_HORIZONTAL_PADDING = 28 // 12px padding * 2 + border + buffer

let measurementCanvas: HTMLCanvasElement | null = null
let measurementCtx: CanvasRenderingContext2D | null = null

function measureCellTextWidth(text: string, font = '14px "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif'): number {
    if (!text) return 0
    if (typeof window === 'undefined') return text.length * 8
    try {
        if (!measurementCanvas) {
            measurementCanvas = document.createElement('canvas')
            measurementCtx = measurementCanvas.getContext('2d')
        }
        if (measurementCtx) {
            measurementCtx.font = font
            return measurementCtx.measureText(text).width
        }
    } catch {
        /* fallback */
    }
    // 纯字符长度估算降级（中文字符约 14px，英文字符约 8px）
    let est = 0
    for (let i = 0; i < text.length; i++) {
        est += text.charCodeAt(i) > 255 ? 14 : 8
    }
    return est
}

function extractCellValueString(val: any): string {
    if (val === null || val === undefined) return 'NULL'
    if (typeof val === 'object') {
        if ('value' in val && typeof val.value !== 'object') {
            return val.isNull ? 'NULL' : String(val.value ?? '')
        }
        try {
            return JSON.stringify(val)
        } catch {
            return String(val)
        }
    }
    return String(val)
}

/**
 * 判断列是否可参与 100% 自动均分扩展
 */
export function isExpandableCol(col: ColDef): boolean {
    return col.autoExpand !== false && canResize(col)
}

function canResize(col: ColDef) {
    return col.resizable !== false && !col.isRowNumber && !['__rownum__', '__rowact__', '__act__'].includes(col.key)
}

/**
 * 根据列名文本长度及表头必要修饰元素自动计算列宽
 */
export function calcColWidthFromName(
    colName: string,
    options?: {
        isPk?: boolean
        isFk?: boolean
        hasFilter?: boolean
        minWidth?: number
        maxWidth?: number
    }
): number {
    const minW = options?.minWidth ?? (options?.hasFilter ? 95 : DEFAULT_GLOBAL_MIN_W)
    const maxW = options?.maxWidth ?? DEFAULT_GLOBAL_MAX_W

    if (!colName) return minW

    const textW = measureCellTextWidth(
        colName,
        '600 13px "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif'
    )

    let extraBuffer = 50
    if (options?.isPk) extraBuffer += 18
    if (options?.isFk) extraBuffer += 27
    if (options?.hasFilter) extraBuffer += 26

    const calculatedW = Math.ceil(textW + extraBuffer)
    return Math.min(maxW, Math.max(minW, calculatedW))
}

export function calculateColumnOptimalWidth(
    col: ColDef,
    rows: any[] | undefined,
    defaultMinW = DEFAULT_GLOBAL_MIN_W,
    defaultMaxW = DEFAULT_GLOBAL_MAX_W
): number {
    if (col.resizable === false && col.width) return col.width
    // 固定的行号列和操作列
    if (col.key === '__rownum__') {
        return col.width || 46
    }
    if (col.key === '__rowact__' || col.key === '__act__') {
        return col.width || 50
    }

    const minW = col.minWidth ?? (col.hasFilter ? 95 : defaultMinW)
    const maxW = Math.max(minW, col.maxWidth ?? defaultMaxW)

    let maxWFound = 0
    let labelStr = ''
    if (typeof col.label === 'string') {
        labelStr = col.label
    } else if (col.key) {
        labelStr = col.key
    }
    if (labelStr) {
        const headerW = calcColWidthFromName(labelStr, {
            isPk: col.isPk,
            isFk: col.isFk,
            hasFilter: col.hasFilter,
            minWidth: minW,
            maxWidth: maxW,
        })
        maxWFound = Math.max(maxWFound, headerW)
    }

    if (rows && rows.length > 0) {
        const sampleCount = Math.min(rows.length, 200)
        for (let i = 0; i < sampleCount; i++) {
            const row = rows[i]
            if (!row) continue
            const rawVal = row[col.key]
            const strVal = extractCellValueString(rawVal)
            if (strVal) {
                const sampleLength = Math.min(strVal.length, 120)
                const textW = measureCellTextWidth(strVal.slice(0, sampleLength)) + CELL_HORIZONTAL_PADDING
                if (textW > maxWFound) {
                    maxWFound = textW
                }
                if (maxWFound >= maxW) {
                    maxWFound = maxW
                    break
                }
            }
        }
    }

    if (maxWFound === 0 && col.width && col.width > 0) {
        maxWFound = col.width
    }

    return Math.min(maxW, Math.max(minW, Math.ceil(maxWFound)))
}

export function rowNumberColumn(key: string, lastRow: number): ColDef {
    const width = Math.max(46, String(lastRow).length * 8 + 14)
    return { key, label: '#', isRowNumber: true, width, resizable: false, align: 'center' }
}

// 部分驱动以字符串返回数值，保留带前导零的编号和混合列的文本排版。
export function numericColumns(keys: string[], rows: Record<string, unknown>[]) {
    const sample = rows.slice(0, 200)
    return new Set(keys.filter(key => {
        let found = false
        for (const row of sample) {
            const value = row?.[key]
            if (value == null) continue
            if (typeof value !== 'number' && !(typeof value === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value))) {
                return false
            }
            found = true
        }
        return found
    }))
}

function minimum(col: ColDef, fallback: number) {
    return col.minWidth ?? (col.hasFilter ? 95 : fallback)
}

function total(widths: number[]) {
    return widths.reduce((sum, w) => sum + w, 0)
}

// 只把空余空间分给可扩展列，达到显式上限的列退出分配。
function fillWidths(cols: ColDef[], base: number[], available: number) {
    const widths = [...base]
    let space = available - total(widths)
    let flexible = cols.map((_, i) => i).filter(i => isExpandableCol(cols[i]))
    while (space > 0 && flexible.length) {
        const share = Math.ceil(space / flexible.length)
        for (const i of flexible) {
            const extra = Math.min(share, space, (cols[i].maxWidth ?? Infinity) - widths[i])
            widths[i] += extra
            space -= extra
        }
        flexible = flexible.filter(i => widths[i] < (cols[i].maxWidth ?? Infinity))
    }
    return widths
}

// 从按下时的列宽出发，只让右侧列吸收差值，避免拖动中左侧边界漂移。
function resizeWidths(cols: ColDef[], base: number[], index: number, width: number, available: number, min: number) {
    const widths = [...base]
    widths[index] = width
    if (!available) return widths
    let space = available - total(widths)
    if (total(base) > available && space < 0) return widths
    for (let i = index + 1; i < cols.length && space !== 0; i++) {
        const col = cols[i]
        if (!canResize(col)) continue
        const next = Math.max(minimum(col, min), Math.min(col.maxWidth ?? Infinity, widths[i] + space))
        space -= next - widths[i]
        widths[i] = next
    }
    return widths
}

export default function ResizableTable({
    cols,
    data,
    rows,
    onColResize,
    children,
    extraHead,
    defaultMinWidth = DEFAULT_GLOBAL_MIN_W,
    defaultMaxWidth,
    className,
    wrapperClassName,
    style,
    fillContainer = true,
}: Props) {
    const { t } = useTranslation('common')
    const wrapperRef = useRef<HTMLDivElement>(null)
    const [wrapperWidth, setWrapperWidth] = useState<number>(0)
    const signature = useMemo(() => JSON.stringify(cols.map(col => col.key)), [cols])
    const [manual, setManual] = useState<{ signature: string; widths: number[] } | null>(null)
    const [preview, setPreview] = useState<{ index: number; widths: number[] } | null>(null)
    const stopDrag = useRef<(() => void) | null>(null)
    const effectiveRows = data ?? rows

    useEffect(() => {
        setManual(null)
        return () => stopDrag.current?.()
    }, [signature])

    useLayoutEffect(() => {
        const el = wrapperRef.current!
        const measure = () => {
            setWrapperWidth(el.clientWidth)
            el.style.setProperty('--table-height', el.clientHeight + 'px')
        }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [])

    const available = fillContainer ? wrapperWidth : 0
    const optimal = useMemo(() => cols.map(col =>
        calculateColumnOptimalWidth(col, effectiveRows, defaultMinWidth, defaultMaxWidth)
    ), [cols, effectiveRows, defaultMinWidth, defaultMaxWidth])

    const layout = useMemo(() => {
        const base = cols.map((col, i) => {
            if (!canResize(col)) return optimal[i]
            const saved = manual?.signature === signature ? manual.widths[i] : undefined
            const initial = saved ?? (typeof col.width === 'number' ? col.width : optimal[i])
            return Math.min(col.maxWidth ?? Infinity, Math.max(minimum(col, defaultMinWidth), initial))
        })
        return fillWidths(cols, base, available)
    }, [cols, manual, signature, optimal, defaultMinWidth, available])

    const widths = preview?.widths ?? layout
    const contentWidth = total(widths)
    const tableWidth = Math.max(contentWidth, wrapperWidth, 1)
    const showFiller = contentWidth < wrapperWidth
    const minAt = (i: number) => minimum(cols[i], defaultMinWidth)
    // 默认上限只限制自动测量，手动调整可用到整个可视区域。
    const resizeLimit = defaultMaxWidth ?? Math.max(DEFAULT_GLOBAL_MAX_W, wrapperWidth)
    const maxAt = (i: number) => cols[i].maxWidth ?? Math.max(resizeLimit, layout[i])
    const resize = (i: number, width: number) => {
        const target = Math.min(maxAt(i), Math.max(minAt(i), Math.round(width)))
        return resizeWidths(cols, layout, i, target, available, defaultMinWidth)
    }
    const commit = (i: number, next: number[]) => {
        if (next[i] === layout[i]) return
        setManual({ signature, widths: next })
        onColResize?.(cols[i].key, next[i])
    }

    function startResize(e: React.MouseEvent, i: number) {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        stopDrag.current?.()
        const startX = e.clientX
        const { cursor, userSelect } = document.body.style
        let frame = 0
        const at = (x: number) => resize(i, layout[i] + x - startX)
        const move = (event: MouseEvent) => {
            cancelAnimationFrame(frame)
            frame = requestAnimationFrame(() => setPreview({ index: i, widths: at(event.clientX) }))
        }
        const finish = (event: MouseEvent) => {
            cancel()
            commit(i, at(event.clientX))
        }
        const keydown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            cancel()
        }
        const cancel = () => {
            cancelAnimationFrame(frame)
            document.removeEventListener('mousemove', move)
            document.removeEventListener('mouseup', finish)
            document.removeEventListener('keydown', keydown, true)
            window.removeEventListener('blur', cancel)
            document.body.style.cursor = cursor
            document.body.style.userSelect = userSelect
            stopDrag.current = null
            setPreview(null)
        }
        stopDrag.current = cancel
        setPreview({ index: i, widths: layout })
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
        document.addEventListener('mousemove', move)
        document.addEventListener('mouseup', finish)
        document.addEventListener('keydown', keydown, true)
        window.addEventListener('blur', cancel)
    }

    function resizeByKey(e: React.KeyboardEvent, i: number) {
        if (preview || !['ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        const step = (e.shiftKey ? 32 : 8) * (e.key === 'ArrowLeft' ? -1 : 1)
        commit(i, resize(i, e.key === 'Enter' ? optimal[i] : layout[i] + step))
    }

    const hint = t('resizeColTooltip')
    return (
        <div
            ref={wrapperRef}
            className={[s.tableWrapper, preview && s.isResizing, wrapperClassName].filter(Boolean).join(' ')}
            style={style}
        >
            <table
                className={[s.table, cols[0]?.isRowNumber && s.indexed, className].filter(Boolean).join(' ')}
                style={{ width: tableWidth }}
            >
                <colgroup>
                    {cols.map((col, i) => <col key={col.key} style={{ width: widths[i] }} />)}
                    {showFiller && <col />}
                </colgroup>
                <thead>
                    <tr>
                        {cols.map((col, i) => {
                            const active = preview?.index === i
                            const label = typeof col.label === 'string' ? col.label : col.key
                            return (
                                <th
                                    key={col.key}
                                    scope="col"
                                    data-align={col.align}
                                    aria-sort={col.sort}
                                    className={active ? s.thResizing : undefined}
                                >
                                    <div className={s.thInner}>
                                        {col.isPk && (
                                            <span className={s.keyIcon} title={t('db:dataTab.pkTooltip')}>
                                                <KeyRound size={13} aria-hidden />
                                            </span>
                                        )}
                                        {typeof col.label === 'string'
                                            ? <span className={s.label} title={label}>{label}</span>
                                            : col.label}
                                    </div>
                                    {canResize(col) && i < cols.length - 1 && (
                                        <div
                                            role="separator"
                                            tabIndex={0}
                                            aria-label={label}
                                            aria-orientation="vertical"
                                            aria-valuemin={minAt(i)}
                                            aria-valuemax={maxAt(i)}
                                            aria-valuenow={widths[i]}
                                            className={s.resizeHandle}
                                            onMouseDown={e => startResize(e, i)}
                                            onDoubleClick={() => commit(i, resize(i, optimal[i]))}
                                            onKeyDown={e => resizeByKey(e, i)}
                                            title={hint}
                                        >
                                            {active && <span className={s.widthTooltip}>{widths[i]} px</span>}
                                        </div>
                                    )}
                                </th>
                            )
                        })}
                        {showFiller && <th aria-hidden />}
                    </tr>
                    {extraHead}
                </thead>
                {children}
            </table>
        </div>
    )
}
