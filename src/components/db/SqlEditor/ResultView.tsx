import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DataTable, Segmented, Select } from '@/components/ui'
import type { DbQueryResult } from '../types'
import { DbNotice } from '../Workspace'
import s from './ResultView.module.less'

const MAX_PLOT_BUCKETS = 200

export function numeric(value: unknown) {
    if (typeof value !== 'number' && !(typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return null
    return Number.isFinite(Number(value)) ? Number(value) : null
}

interface PlotBucket {
    value: number | null
    repIdx: number
    start: number
    end: number
}

export default function ResultView({ result, mode }: { result: DbQueryResult; mode: string }) {
    const { t } = useTranslation('db')
    const { rows, columns } = result
    const [axis, setAxis] = useState<string>()
    const [measure, setMeasure] = useState('')
    const [kind, setKind] = useState('bar')
    const [selection, setSelection] = useState(-1)
    const [size, setSize] = useState(50)
    const [page, setPage] = useState(1)
    const [hoverBucket, setHoverBucket] = useState(-1)
    const tableRef = useRef<HTMLDivElement>(null)

    const numbers = useMemo(() => mode === 'table' ? [] :
        columns.filter(col => rows.some(row => numeric(row[col]) != null)), [columns, rows, mode])
    const y = numbers.includes(measure) ? measure : numbers[0]
    const x = axis ?? columns.find(col => !numbers.includes(col)) ?? columns.find(col => col !== y) ?? ''
    const title = (i: number) => x ? String(rows[i]?.[x] ?? 'NULL') : String(i + 1)
    const chart = mode !== 'table' && numbers.length > 0
    const table = mode !== 'chart' || !chart
    const data = useMemo(() => rows.map((row, i) => ({ row, index: i })), [rows])

    const tableColumns = useMemo(() => columns.map(col => ({
        title: col,
        key: col,
        dataIndex: 'row' as const,
        render: (row: Record<string, any>) => row[col] == null
            ? <i style={{ color: 'var(--text-faint)' }}>NULL</i>
            : typeof row[col] === 'object' ? JSON.stringify(row[col]) : String(row[col]),
    })), [columns])

    const plot = useMemo(() => {
        if (!chart || !rows.length) return null
        const values = rows.map(row => numeric(row[y]))
        const validCount = values.reduce<number>((cnt, v) => cnt + (v != null ? 1 : 0), 0)

        const bucketCount = Math.min(rows.length, MAX_PLOT_BUCKETS)
        const bucketSize = rows.length / bucketCount
        const buckets: PlotBucket[] = []

        for (let b = 0; b < bucketCount; b++) {
            const start = Math.floor(b * bucketSize)
            const end = b === bucketCount - 1 ? rows.length : Math.floor((b + 1) * bucketSize)
            let sum = 0
            let cnt = 0
            let repIdx = start
            for (let idx = start; idx < end; idx++) {
                const v = values[idx]
                if (v != null) {
                    if (cnt === 0) repIdx = idx
                    sum += v
                    cnt++
                }
            }
            buckets.push({
                value: cnt > 0 ? sum / cnt : null,
                repIdx,
                start,
                end: end - 1,
            })
        }

        const bucketVals = buckets.map(b => b.value).filter((v): v is number => v != null)
        const lo = Math.min(0, ...bucketVals)
        const hi = Math.max(0, ...bucketVals)
        const pos = (v: number) => 176 - 164 * (v - lo) / (hi - lo || 1)
        const step = 500 / buckets.length
        const base = pos(0)
        let path = ''
        let connected = false
        buckets.forEach((b, i) => {
            if (b.value == null) { connected = false; return }
            const cx = (i + .5) * step
            if (kind === 'bar') path += 'M' + cx + ' ' + base + 'V' + pos(b.value)
            else path += (connected ? 'L' : 'M') + cx + ' ' + pos(b.value) + 'h0.01'
            connected = true
        })
        return { path, buckets, step, hi, lo, pos, skipped: rows.length - validCount }
    }, [chart, rows, y, kind])

    const activeBucketIdx = useMemo(() => {
        if (hoverBucket >= 0) return hoverBucket
        if (selection < 0 || !plot) return -1
        return plot.buckets.findIndex(b => selection >= b.start && selection <= b.end)
    }, [hoverBucket, selection, plot])

    const activeRowIdx = activeBucketIdx >= 0 && plot ? plot.buckets[activeBucketIdx].repIdx : selection
    const selectedVal = activeBucketIdx >= 0 && plot ? plot.buckets[activeBucketIdx].value : null

    function select(i: number) {
        setSelection(i)
        setPage(Math.floor(i / size) + 1)
    }

    useEffect(() => {
        if (selection < 0 || !table) return
        const raf = requestAnimationFrame(() => {
            const el = tableRef.current?.querySelector('tr[aria-selected="true"]')
            el?.scrollIntoView({ block: 'nearest' })
        })
        return () => cancelAnimationFrame(raf)
    }, [selection, page, table])

    const axisOptions = useMemo(() => [
        { label: t('workspace.row'), value: '' },
        ...columns.map(c => ({ label: c, value: c })),
    ], [columns, t])

    const measureOptions = useMemo(() => numbers.map(c => ({ label: c, value: c })), [numbers])

    if (!rows.length) return <DbNotice />
    return <>
        {mode !== 'table' && !chart && <DbNotice>{t('workspace.noNumber')}</DbNotice>}
        <div className={s.layout}>
            {table && <div className={s.table} ref={tableRef}>
                <DataTable size="sm" dataSource={data} rowKey="index"
                    pagination={{ pageSize: size, current: page, showSizeChanger: true, onChange: (p, n) => { setPage(p); setSize(n) } }}
                    scroll={{ x: 'max-content', y: 'max(125px, calc(100vh - 480px))' }}
                    onRow={item => ({
                        'aria-selected': item.index === selection || undefined,
                        onClick: () => select(item.index),
                        style: {
                            background: item.index === activeRowIdx ? 'var(--accent-soft)' : undefined,
                            cursor: chart ? 'pointer' : undefined,
                        },
                    })}
                    columns={tableColumns} />
            </div>}
            {chart && plot && <div className={s.plot}>
                <div className={s.tools}>
                    <Segmented size="sm" value={kind} onValueChange={v => setKind(String(v))}
                        options={['bar', 'line'].map(value => ({ value, label: t('workspace.' + value) }))} />
                    <Select size="sm" className={s.axisSelect} value={x} options={axisOptions}
                        placeholder={t('workspace.category')} onValueChange={val => setAxis(String(val))} />
                    <Select size="sm" className={s.axisSelect} value={y} options={measureOptions}
                        placeholder={t('workspace.value')} onValueChange={val => setMeasure(String(val))} />
                </div>
                <div className={s.summary}>{t('workspace.range', { count: rows.length })}
                    {plot.skipped > 0 && ' · ' + t('workspace.nulls', { count: plot.skipped })}
                    {activeRowIdx >= 0 && (
                        <strong>
                            {title(activeRowIdx)} · {selectedVal != null ? Number(selectedVal.toPrecision(6)) : '—'}
                        </strong>
                    )}
                </div>
                <div className={s.figure}>
                    <div className={s.scale}>{[plot.hi, (plot.hi + plot.lo) / 2, plot.lo].map((n, i) =>
                        <span key={i}>{Number(n.toPrecision(4))}</span>)}</div>
                    <svg role="img" aria-label={y} viewBox="0 0 500 190" preserveAspectRatio="none"
                        onMouseMove={e => {
                            const box = e.currentTarget.getBoundingClientRect()
                            const idx = Math.max(0, Math.min(plot.buckets.length - 1, Math.floor((e.clientX - box.left) / box.width * plot.buckets.length)))
                            setHoverBucket(idx)
                        }}
                        onMouseLeave={() => setHoverBucket(-1)}
                        onClick={() => { if (hoverBucket >= 0) select(plot.buckets[hoverBucket].repIdx) }}>
                        <path d="M0 12H500 M0 94H500 M0 176H500" stroke="var(--split-line)" strokeDasharray="4 3" />
                        <path d={plot.path} fill="none" stroke="var(--accent)" strokeLinecap={kind === 'bar' ? 'butt' : 'round'}
                            strokeWidth={kind === 'bar' ? Math.min(60, Math.max(0.8, plot.step * .68)) : 2} />
                        {selectedVal != null && activeBucketIdx >= 0 && (
                            <circle cx={(activeBucketIdx + .5) * plot.step} cy={plot.pos(selectedVal)} r={5}
                                fill="var(--ok-text)" stroke="var(--stage-bg)" strokeWidth={1.5} />
                        )}
                    </svg>
                    <div className={s.labels}>{Array.from({ length: Math.min(5, rows.length) }, (_, i) => {
                        const idx = Math.round(i * (rows.length - 1) / Math.min(4, rows.length - 1 || 1))
                        return <button key={idx} title={title(idx)} onClick={() => select(idx)}>{title(idx)}</button>
                    })}</div>
                </div>
            </div>}
        </div>
    </>
}
