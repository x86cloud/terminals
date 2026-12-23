import React, { useEffect, useMemo, useRef, useState } from 'react'
import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/common'
import 'highlight.js/styles/atom-one-dark.css'
import i18n from '@/i18n'
import s from './MarkdownViewer.module.less'

interface MarkdownViewerProps {
    content?: string
    streaming?: boolean
    variant?: 'default' | 'minimal'
    className?: string
    onWikiLinkClick?: (target: string) => void
}

function preprocessWikiLinks(raw: string): string {
    // Preserve fenced code blocks and inline code spans untouched
    const segments = raw.split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    return segments
        .map((seg, idx) => {
            if (idx % 2 === 1) return seg
            return seg.replace(/\[\[([^[\]\n]+?)\]\]/g, (_match, inner: string) => {
                const parts = inner.split('|')
                const target = parts[0].split('#')[0].trim()
                const label = (parts[1] || parts[0]).trim()
                if (!target) return _match
                return `[${label}](#wiki-link:${encodeURIComponent(target)})`
            })
        })
        .join('')
}

// 初始化全局单例 markdown-it 解析器，配置极致性能与 GFM 规则
const md = new MarkdownIt({
    html: false,
    xhtmlOut: false,
    breaks: true,
    linkify: true,
    typographer: false,
})

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-z0-9+/=\s]+$/i

// 严格白名单校验链接与图片 URL，阻止 javascript:/vbscript:/data:text/html 等危险协议
md.validateLink = (rawUrl: string): boolean => {
    const url = String(rawUrl || '').trim()
    if (!url) return false
    if (url.startsWith('#') || url.startsWith('/') || url.startsWith('./') || url.startsWith('../')) {
        return true
    }
    const compact = url.replace(/[\u0000-\u0020]+/g, '')
    const colonIdx = compact.indexOf(':')
    if (colonIdx === -1) {
        return true
    }
    const slashIdx = compact.indexOf('/')
    const queryIdx = compact.indexOf('?')
    const hashIdx = compact.indexOf('#')
    const firstDelim = Math.min(
        slashIdx === -1 ? Infinity : slashIdx,
        queryIdx === -1 ? Infinity : queryIdx,
        hashIdx === -1 ? Infinity : hashIdx
    )
    if (colonIdx > firstDelim) {
        return true
    }
    const scheme = compact.slice(0, colonIdx + 1).toLowerCase()
    if (scheme === 'http:' || scheme === 'https:' || scheme === 'mailto:') {
        return true
    }
    if (scheme === 'data:') {
        return SAFE_DATA_IMAGE_RE.test(url)
    }
    return false
}

const MAX_CODE_CARD_CACHE = 200
const codeCardCache = new Map<string, string>()

// 辅助函数：渲染统一且紧凑的代码块卡片（带有限容量缓存，避免流式输出时重复高亮已完成代码块）
function renderCodeCard(content: string, rawLang: string): string {
    const cacheKey = `${i18n.language}\0${rawLang}\0${content}`
    const cached = codeCardCache.get(cacheKey)
    if (cached !== undefined) {
        return cached
    }

    const validLang = rawLang && hljs.getLanguage(rawLang) ? rawLang : ''
    // 去除首尾多余换行符，防止 pre-wrap 模式下在代码块首尾渲染空白空行
    const cleanContent = content.replace(/\r\n/g, '\n').replace(/^\n+/, '').replace(/\n+$/, '')
    let highlighted = ''
    try {
        if (validLang) {
            highlighted = hljs.highlight(cleanContent, { language: validLang, ignoreIllegals: true }).value
        } else {
            highlighted = md.utils.escapeHtml(cleanContent)
        }
    } catch {
        highlighted = md.utils.escapeHtml(cleanContent)
    }

    const lines = cleanContent.split('\n')
    const lineCount = lines.length
    const isLongCode = lineCount > 25
    const langDisplay = validLang || (rawLang ? rawLang.toLowerCase() : 'code')
    const safeLang = md.utils.escapeHtml(langDisplay)
    const safeClassLang = validLang ? `language-${md.utils.escapeHtml(validLang)}` : ''
    const expandText = md.utils.escapeHtml(
        i18n.t('common:expandAllCode', '展开全部代码 ({{count}} 行)', { count: lineCount })
    )

    // 注意：整个 HTML 必须保持单行紧凑无多余模板换行与制表符缩进，避免在 pre/code 内被解析为实际空行
    const html = `<div class="${s.codeBlockContainer} ${isLongCode ? s.collapsibleCode : ''}"><div class="${s.codeHeader}"><span class="${s.langTag}">${safeLang}</span></div><div class="${s.codeContentWrap}"><pre class="${s.codePre}"><code class="hljs ${s.wrapCode} ${safeClassLang}">${highlighted}</code></pre>${isLongCode ? `<div class="${s.codeExpandOverlay}"><button type="button" class="${s.expandCodeBtn}">${expandText}</button></div>` : ''}</div></div>\n`
    if (codeCardCache.size >= MAX_CODE_CARD_CACHE) {
        const oldestKey = codeCardCache.keys().next().value
        if (oldestKey !== undefined) {
            codeCardCache.delete(oldestKey)
        }
    }
    codeCardCache.set(cacheKey, html)
    return html
}

// 自定义代码块 (fence 语法 ```lang ... ```) 渲染器
md.renderer.rules.fence = function (tokens, idx) {
    const token = tokens[idx]
    const info = token.info ? md.utils.unescapeAll(token.info).trim() : ''
    const langName = info ? info.split(/\s+/g)[0] : ''
    return renderCodeCard(token.content, langName)
}

// 自定义缩进代码块 (4空格/Tab 缩进) 渲染器
md.renderer.rules.code_block = function (tokens, idx) {
    const token = tokens[idx]
    return renderCodeCard(token.content, '')
}

// 默认链接在系统外部浏览器/新窗口打开
const defaultRender = md.renderer.rules.link_open || function (tokens, idx, options, _env, self) {
    return self.renderToken(tokens, idx, options)
}
md.renderer.rules.link_open = function (tokens, idx, options, env, self) {
    const href = String(tokens[idx].attrGet('href') || '')
    if (!href.startsWith('#wiki-link:')) {
        tokens[idx].attrSet('target', '_blank')
        tokens[idx].attrSet('rel', 'noopener noreferrer')
    }
    return defaultRender(tokens, idx, options, env, self)
}

// 表格包装容器，确保在窄屏下支持水平滚动
md.renderer.rules.table_open = function () {
    return `<div class="${s.tableContainer}"><table>`
}
md.renderer.rules.table_close = function () {
    return `</table></div>`
}

function renderMarkdownText(raw: string, enableWikiLinks: boolean): string {
    return md.render(enableWikiLinks ? preprocessWikiLinks(raw || '') : raw || '')
}

function splitStableMarkdownBlocks(raw: string): { stable: string[]; trailing: string } {
    const normalized = raw.replace(/\r\n/g, '\n')
    const lines = normalized.split('\n')
    const blocks: string[] = []
    let startIdx = 0
    let fenceMarker: string | null = null

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const trimmed = line.trimStart()
        const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/)
        if (fenceMatch) {
            const marker = fenceMatch[1]
            if (!fenceMarker) {
                fenceMarker = marker
            } else if (marker[0] === fenceMarker[0] && marker.length >= fenceMarker.length) {
                fenceMarker = null
            }
        } else if (!fenceMarker && trimmed === '' && i > startIdx) {
            const chunk = lines.slice(startIdx, i).join('\n').trim()
            if (chunk) {
                blocks.push(chunk)
            }
            startIdx = i + 1
        }
    }

    const trailing = lines.slice(startIdx).join('\n')
    if (blocks.length === 0) {
        return { stable: [], trailing: normalized }
    }
    return { stable: blocks, trailing }
}

const StableMarkdownBlock = React.memo(({ raw, enableWikiLinks }: { raw: string; enableWikiLinks: boolean }) => {
    const html = useMemo(() => renderMarkdownText(raw, enableWikiLinks), [raw, enableWikiLinks])
    return <div dangerouslySetInnerHTML={{ __html: html }} />
})

export const MarkdownViewer: React.FC<MarkdownViewerProps> = React.memo(({
    content = '',
    streaming = false,
    variant = 'default',
    className = '',
    onWikiLinkClick,
}) => {
    const containerRef = useRef<HTMLDivElement>(null)
    const [renderedHtml, setRenderedHtml] = useState<string>('')
    const [stableBlocks, setStableBlocks] = useState<string[]>([])
    const rafIdRef = useRef<number | null>(null)
    const latestContentRef = useRef<string>(content)
    const enableWikiLinks = Boolean(onWikiLinkClick)

    latestContentRef.current = content

    useEffect(() => {
        return () => {
            if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current)
                rafIdRef.current = null
            }
        }
    }, [])

    // 流式 60fps 节流渲染：已完成的块保持稳定挂载，仅尾部活动块随 rAF 更新
    useEffect(() => {
        if (!streaming) {
            if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current)
                rafIdRef.current = null
            }
            setStableBlocks((prev) => (prev.length > 0 ? [] : prev))
            setRenderedHtml(renderMarkdownText(content, enableWikiLinks))
            return
        }

        if (rafIdRef.current === null) {
            rafIdRef.current = requestAnimationFrame(() => {
                rafIdRef.current = null
                const { stable, trailing } = splitStableMarkdownBlocks(latestContentRef.current)
                setStableBlocks((prev) => {
                    if (prev.length === stable.length && prev.every((v, i) => v === stable[i])) {
                        return prev
                    }
                    return stable
                })
                setRenderedHtml(renderMarkdownText(trailing, enableWikiLinks))
            })
        }
    }, [content, streaming, enableWikiLinks])

    // 事件委托：处理展开超长代码块与 Wiki 双向链接点击
    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement
        const wikiAnchor = target.closest('a[href^="#wiki-link:"]') as HTMLAnchorElement | null
        if (wikiAnchor && onWikiLinkClick) {
            e.preventDefault()
            e.stopPropagation()
            const href = wikiAnchor.getAttribute('href') || ''
            const encoded = href.slice('#wiki-link:'.length)
            if (encoded) {
                onWikiLinkClick(decodeURIComponent(encoded))
            }
            return
        }

        const expandBtn = target.closest(`.${s.expandCodeBtn}`) as HTMLButtonElement | null
        if (expandBtn) {
            e.stopPropagation()
            e.preventDefault()
            const card = expandBtn.closest(`.${s.codeBlockContainer}`)
            if (card) {
                card.classList.toggle(s.expanded)
                const isExpanded = card.classList.contains(s.expanded)
                expandBtn.textContent = isExpanded
                    ? i18n.t('common:collapseCode', '收起代码')
                    : i18n.t('common:expandCode', '展开全部代码')
            }
        }
    }

    return (
        <div
            ref={containerRef}
            className={`${s.markdownWrapper} ${variant === 'minimal' ? s.minimal : ''} ${className}`}
            onClick={handleClick}
        >
            {stableBlocks.map((block, idx) => (
                <StableMarkdownBlock key={idx} raw={block} enableWikiLinks={enableWikiLinks} />
            ))}
            <div dangerouslySetInnerHTML={{ __html: renderedHtml }} />
        </div>
    )
})

export default MarkdownViewer
