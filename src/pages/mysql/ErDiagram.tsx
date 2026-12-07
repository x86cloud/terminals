import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Tooltip } from '@/components/ui'
import { PanelLeft, Minimize2, Maximize2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import my from '@/pages/mysql/ErDiagram.module.less'
import sh from '@/pages/mysql/mysqlShared.module.less'
import { Schema } from '@/pages/mysql/mysqlTypes'

export default function ErDiagram({
    schema,
    busy,
}: {
    schema: Schema
    busy: boolean
}) {
    const { t } = useTranslation(['db', 'common'])
    const canvasRef = useRef<HTMLDivElement>(null)
    const [{ scale, pan }, setViewState] = useState<{ scale: number; pan: { x: number; y: number } }>({
        scale: 1,
        pan: { x: 0, y: 0 },
    })
    const [isDragging, setIsDragging] = useState(false)
    const [isFullscreen, setIsFullscreen] = useState(false)

    const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
    const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })

    const ER = useMemo(() => {
        const colH = 20
        const gapX = 50
        const gapY = 46
        const charW = 7.5
        const padW = 24
        const n = schema.tables.length
        if (n === 0) return { positions: {}, svgW: 0, svgH: 0, tblW: 160 }

        let maxLineLen = 0
        let totalH = 0
        schema.tables.forEach((t) => {
            maxLineLen = Math.max(maxLineLen, String(t.name).length)
            const h = 22 + 14 + t.columns.length * colH + 10
            totalH += h
            t.columns.forEach((c: any) => {
                const label = `${c.key === 'PRI' ? '🔑 ' : ''}${c.name} ${c.type}`
                maxLineLen = Math.max(maxLineLen, label.length)
            })
        })

        // 限制单个表卡片的最大宽度在 180px ~ 280px 之间，防止超长字段/类型无限制拉宽整个画布
        const tblW = Math.min(280, Math.max(180, maxLineLen * charW + padW))
        const avgH = totalH / n

        // 根据 16:9 / 16:10 显示器比例（~1.6），结合平均表高度智能推导最优质的网格矩阵列数
        // 使得生成的全图宽高比趋近视口比例，防止多表时高度被压缩、宽度被拉得过宽
        const targetRatio = 1.6
        let cols = Math.max(2, Math.round(Math.sqrt((n * avgH * targetRatio) / tblW)))
        if (n <= 2) cols = 2
        else if (n <= 4) cols = 3

        const positions: Record<string, { x: number; y: number; h: number }> = {}
        let x = 0
        let y = 0
        let rowBottom = 0
        let contentRight = 0
        let contentBottom = 0

        schema.tables.forEach((t, i) => {
            const h = 22 + 14 + t.columns.length * colH + 10
            positions[t.name] = { x, y, h }
            rowBottom = Math.max(rowBottom, y + h)
            contentRight = Math.max(contentRight, x + tblW)
            contentBottom = Math.max(contentBottom, y + h)
            x += tblW + gapX
            if ((i + 1) % cols === 0) {
                x = 0
                y = rowBottom + gapY
                rowBottom = 0
            }
        })

        const svgW = contentRight
        const svgH = contentBottom
        return { positions, svgW, svgH, tblW }
    }, [schema])

    // 智能计算合适比例并居中展示 ER 图
    const autoFit = useCallback(() => {
        if (!canvasRef.current || ER.svgW === 0 || ER.svgH === 0) return
        const rect = canvasRef.current.getBoundingClientRect()
        // 预留 60px 边距（四周各 30px），保证表头与所有字段完整在视口内展示
        const padding = 60
        const containerW = rect.width - padding
        const containerH = rect.height - padding
        if (containerW <= 0 || containerH <= 0) return

        const scaleX = containerW / ER.svgW
        const scaleY = containerH / ER.svgH
        const fitScale = Math.min(scaleX, scaleY)
        // 缩放范围允许在 0.05 到 1.5 之间自适应，无强行 Clamping 截断
        const finalScale = Math.max(0.05, Math.min(1.5, fitScale))

        const fitX = (rect.width - ER.svgW * finalScale) / 2
        const fitY = (rect.height - ER.svgH * finalScale) / 2

        setViewState({
            scale: finalScale,
            pan: { x: fitX, y: fitY },
        })
    }, [ER.svgW, ER.svgH])

    // 初始渲染或尺寸变动由 ResizeObserver 负责精确自适应

    // 按 Esc 键退出全屏
    useEffect(() => {
        if (!isFullscreen) return
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                setIsFullscreen(false)
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [isFullscreen])

    // 监听容器 Resize 事件
    useEffect(() => {
        const el = canvasRef.current
        if (!el || typeof ResizeObserver === 'undefined') return
        const ro = new ResizeObserver((entries) => {
            for (const entry of entries) {
                if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
                    autoFit()
                }
            }
        })
        ro.observe(el)
        return () => ro.disconnect()
    }, [autoFit])

    const handleMouseDown = (e: React.MouseEvent) => {
        if (e.button !== 0) return
        setIsDragging(true)
        dragStartRef.current = { x: e.clientX, y: e.clientY }
        panStartRef.current = { ...pan }
    }

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging) return
        const dx = e.clientX - dragStartRef.current.x
        const dy = e.clientY - dragStartRef.current.y
        setViewState((prev) => ({
            ...prev,
            pan: {
                x: panStartRef.current.x + dx,
                y: panStartRef.current.y + dy,
            },
        }))
    }

    const handleMouseUp = () => setIsDragging(false)

    // 监听非被动 (passive: false) 滚轮事件，防止浏览器 preventDefault 报错
    useEffect(() => {
        const elem = canvasRef.current
        if (!elem) return

        const onWheel = (e: WheelEvent) => {
            e.preventDefault()
            const delta = e.deltaY > 0 ? -0.06 : 0.06
            const rect = elem.getBoundingClientRect()
            const mouseX = e.clientX - rect.left
            const mouseY = e.clientY - rect.top

            setViewState((prev) => {
                const prevScale = prev.scale
                const nextScale = Math.max(0.05, Math.min(3, +(prevScale + delta).toFixed(2)))
                const ratio = nextScale / prevScale
                return {
                    scale: nextScale,
                    pan: {
                        x: mouseX - (mouseX - prev.pan.x) * ratio,
                        y: mouseY - (mouseY - prev.pan.y) * ratio,
                    },
                }
            })
        }

        elem.addEventListener('wheel', onWheel, { passive: false })
        return () => elem.removeEventListener('wheel', onWheel)
    }, [])

    return (
        <div className={`${my.erWrap} ${isFullscreen ? my.fullscreen : ''}`}>
            <div className={my.erToolBar} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px' }}>
                <Tooltip content={t('db:er.zoomOut')}>
                    <Button
                        size="sm"
                        style={{ width: 24, padding: 0 }}
                        onClick={() => setViewState((prev) => ({ ...prev, scale: Math.max(0.05, +(prev.scale - 0.1).toFixed(2)) }))}
                    >
                        −
                    </Button>
                </Tooltip>
                <span className={my.erZoomVal} style={{ fontSize: 12, fontWeight: 500 }}>{Math.round(scale * 100)}%</span>
                <Tooltip content={t('db:er.zoomIn')}>
                    <Button
                        size="sm"
                        style={{ width: 24, padding: 0 }}
                        onClick={() => setViewState((prev) => ({ ...prev, scale: Math.min(3, +(prev.scale + 0.1).toFixed(2)) }))}
                    >
                        +
                    </Button>
                </Tooltip>
                <Tooltip content={t('db:er.scale100')}>
                    <Button
                        size="sm"
                        onClick={() => setViewState((prev) => ({ ...prev, scale: 1 }))}
                    >
                        100%
                    </Button>
                </Tooltip>
                <Tooltip content={t('db:er.fitCenter')}>
                    <Button
                        size="sm"
                        variant="primary"
                        icon={<PanelLeft size={12} />}
                        onClick={autoFit}
                    >
                        {t('db:er.fitCanvas')}
                    </Button>
                </Tooltip>
                <Tooltip content={isFullscreen ? t('db:er.fullscreenEsc') : t('db:er.fullscreenEnter')}>
                    <Button
                        size="sm"
                        variant={isFullscreen ? 'danger' : 'secondary'}
                        icon={isFullscreen ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                        onClick={() => setIsFullscreen((v) => !v)}
                    >
                        {isFullscreen ? t('db:er.exitFullscreen') : t('db:er.fullscreen')}
                    </Button>
                </Tooltip>
                <span style={{ marginLeft: 'auto' }} />
                <span className={my.erHint} style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                    {isFullscreen
                        ? t('db:er.fullscreenHint')
                        : t('db:er.panZoomHint')}
                </span>
            </div>

            {schema.tables.length === 0 ? (
                <div className={`${sh.mysqlEmpty}`}>{busy ? t('db:er.loading') : t('db:er.empty')}</div>
            ) : (
                <div
                    ref={canvasRef}
                    className={`${my.erCanvas} ${isDragging ? my.dragging : ''}`}
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={handleMouseUp}
                >
                    <svg
                        className={my.erSvg}
                        width={ER.svgW}
                        height={ER.svgH}
                        style={{
                            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
                            transformOrigin: '0 0',
                        }}
                    >
                        <defs>
                            <marker
                                id="fk-arrow"
                                viewBox="0 0 10 10"
                                refX="8"
                                refY="5"
                                markerWidth="6"
                                markerHeight="6"
                                orient="auto-start-reverse"
                            >
                                <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#5b9bff" />
                            </marker>
                        </defs>
                        {schema.foreignKeys.map((fk, i) => {
                            const from = ER.positions[fk.fromTable]
                            const to = ER.positions[fk.toTable]
                            if (!from || !to) return null

                            let x1: number
                            let y1: number
                            let x2: number
                            let y2: number
                            let cx1: number
                            let cy1: number
                            let cx2: number
                            let cy2: number

                            if (from.x + ER.tblW <= to.x) {
                                x1 = from.x + ER.tblW
                                y1 = from.y + Math.min(from.h / 2, 40)
                                x2 = to.x
                                y2 = to.y + Math.min(to.h / 2, 40)
                                const mx = (x1 + x2) / 2
                                cx1 = mx
                                cy1 = y1
                                cx2 = mx
                                cy2 = y2
                            } else if (to.x + ER.tblW <= from.x) {
                                x1 = from.x
                                y1 = from.y + Math.min(from.h / 2, 40)
                                x2 = to.x + ER.tblW
                                y2 = to.y + Math.min(to.h / 2, 40)
                                const mx = (x1 + x2) / 2
                                cx1 = mx
                                cy1 = y1
                                cx2 = mx
                                cy2 = y2
                            } else {
                                x1 = from.x + ER.tblW
                                y1 = from.y + Math.min(from.h / 2, 40)
                                x2 = to.x + ER.tblW
                                y2 = to.y + Math.min(to.h / 2, 40)
                                const arcOffset = 45
                                cx1 = Math.max(x1, x2) + arcOffset
                                cy1 = y1
                                cx2 = Math.max(x1, x2) + arcOffset
                                cy2 = y2
                            }

                            return (
                                <path
                                    key={i}
                                    d={`M ${x1} ${y1} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x2} ${y2}`}
                                    className={my.fkPath}
                                    markerEnd="url(#fk-arrow)"
                                >
                                    <title>{`${fk.fromTable}.${fk.fromColumn} → ${fk.toTable}.${fk.toColumn}`}</title>
                                </path>
                            )
                        })}
                        {schema.tables.map((t) => {
                            const pos = ER.positions[t.name]
                            if (!pos) return null
                            const maxChars = Math.max(12, Math.floor((ER.tblW - 20) / 7.5))
                            const tableNameDisplay = t.name.length > maxChars ? `${t.name.slice(0, maxChars - 1)}…` : t.name
                            return (
                                <g
                                    key={t.name}
                                    transform={`translate(${pos.x}, ${pos.y})`}
                                    className={my.erTableGroup}
                                >
                                    <rect width={ER.tblW} height={pos.h} rx={5} className={my.erTable} />
                                    <rect width={ER.tblW} height={22} rx={5} className={my.erTableHead} />
                                    <text x={8} y={15} className={my.erTableName}>
                                        <title>{t.name}</title>
                                        {tableNameDisplay}
                                    </text>
                                    {t.columns.map((c: any, ci: number) => {
                                        const isPri = c.key === 'PRI'
                                        const priIcon = isPri ? '🔑 ' : ''
                                        const fullLabel = `${c.name} ${c.type}`
                                        const availChars = maxChars - (isPri ? 2 : 0)
                                        const colDisplay = fullLabel.length > availChars ? `${fullLabel.slice(0, availChars - 1)}…` : fullLabel
                                        return (
                                            <text key={ci} x={8} y={22 + 14 + ci * 20} className={my.erCol}>
                                                <title>{`${priIcon}${fullLabel}`}</title>
                                                {priIcon}
                                                {colDisplay}
                                            </text>
                                        )
                                    })}
                                </g>
                            )
                        })}
                    </svg>
                </div>
            )}
        </div>
    )
}
