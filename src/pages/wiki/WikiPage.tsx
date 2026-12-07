import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Inline, Input, Modal, Segmented, Select, Tag, Tooltip, toast } from '@/components/ui'
import {
    BookOpen,
    CheckCircle2,
    FilePlus2,
    Folder,
    FolderOpen,
    Network,
    RefreshCw,
    RotateCcw,
    Sparkles,
    Stethoscope,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { API, subscribe } from '@/api'
import { useSession } from '@/contexts/SessionContext'
import type {
    AppSettings,
    WikiGraphData,
    WikiInfo,
    WikiLintReport,
    WikiPageDetail,
    WikiTreeNode,
} from '@/types'
import WikiGraphView from './components/WikiGraphView'
import WikiIngestModal from './components/WikiIngestModal'
import WikiMetaPanel from './components/WikiMetaPanel'
import WikiTree from './components/WikiTree'
import WikiViewer from './components/WikiViewer'
import s from './WikiPage.module.less'

interface Props {
    settings: AppSettings
    onUpdateSettings?: (newSettings: AppSettings) => Promise<void>
    active?: boolean
}

export default function WikiPage({ settings, onUpdateSettings, active = true }: Props) {
    const { t } = useTranslation(['wiki', 'common'])
    const { dispatchAgentPrompt } = useSession()

    const [viewMode, setViewMode] = useState<'docs' | 'graph'>('docs')
    const [info, setInfo] = useState<WikiInfo | null>(null)
    const [tree, setTree] = useState<WikiTreeNode[]>([])
    const [selectedPath, setSelectedPath] = useState<string | null>('index.md')
    const [pageDetail, setPageDetail] = useState<WikiPageDetail | null>(null)
    const [graph, setGraph] = useState<WikiGraphData>({ nodes: [], edges: [] })

    const [ingestOpen, setIngestOpen] = useState(false)
    const [newPageOpen, setNewPageOpen] = useState(false)
    const [newCategory, setNewCategory] = useState('runbooks')
    const [newSlug, setNewSlug] = useState('')
    const [newHeading, setNewHeading] = useState('')
    const [lintOpen, setLintOpen] = useState(false)
    const [lintLoading, setLintLoading] = useState(false)
    const [lintReport, setLintReport] = useState<WikiLintReport | null>(null)

    const pageSeqRef = useRef(0)
    const activeRef = useRef(active)
    activeRef.current = active
    const dirtyRef = useRef<{ overview: boolean; graph: boolean; pagePath: string | null } | null>(null)

    const loadOverview = useCallback(async () => {
        try {
            const [infoRes, treeRes] = await Promise.all([
                API.wikiGetInfo(),
                API.wikiListTree(),
            ])
            setInfo(infoRes)
            setTree(treeRes)
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
        }
    }, [])

    const loadPage = useCallback(async (relPath: string) => {
        const seq = ++pageSeqRef.current
        try {
            const detail = await API.wikiReadPage(relPath)
            if (seq !== pageSeqRef.current) return
            setSelectedPath(detail.relPath)
            setPageDetail(detail)
        } catch (err) {
            if (seq !== pageSeqRef.current) return
            toast.error(typeof err === 'string' ? err : String(err))
        }
    }, [])

    const loadGraph = useCallback(async () => {
        try {
            const g = await API.wikiGetGraph()
            setGraph(g)
        } catch {
            /* ignore */
        }
    }, [])

    useEffect(() => {
        void loadOverview()
        void loadPage('index.md')
    }, [loadOverview, loadPage, settings.aiWikiDir])

    useEffect(() => {
        if (viewMode === 'graph' && active) {
            void loadGraph()
        }
    }, [viewMode, active, loadGraph])

    useEffect(() => {
        const unsub = subscribe('wiki:changed', (payload: any) => {
            const changedPath = String(payload?.relPath || '')
            const shouldReloadPage = Boolean(selectedPath && (!changedPath || changedPath === selectedPath))
            if (!activeRef.current) {
                const prev = dirtyRef.current
                dirtyRef.current = {
                    overview: true,
                    graph: Boolean(prev?.graph || viewMode === 'graph'),
                    pagePath: shouldReloadPage ? selectedPath : prev?.pagePath ?? null,
                }
                return
            }
            void loadOverview()
            if (viewMode === 'graph') {
                void loadGraph()
            }
            if (shouldReloadPage && selectedPath) {
                void loadPage(selectedPath).catch(() => {})
            }
        })
        return () => unsub()
    }, [loadOverview, loadGraph, loadPage, selectedPath, viewMode])

    useEffect(() => {
        if (!active || !dirtyRef.current) return
        const pending = dirtyRef.current
        dirtyRef.current = null
        if (pending.overview) void loadOverview()
        if (pending.graph || viewMode === 'graph') void loadGraph()
        if (pending.pagePath) void loadPage(pending.pagePath).catch(() => {})
    }, [active, viewMode, loadOverview, loadGraph, loadPage])

    const resolveAndNavigateLink = useCallback(
        (target: string) => {
            // Try outbound resolved path first if current page has it
            const resolved = pageDetail?.outboundLinks.find(
                (ol) =>
                    !ol.broken &&
                    (ol.raw === target || ol.relPath === target || ol.title === target)
            )
            if (resolved?.relPath) {
                void loadPage(resolved.relPath)
                return
            }

            const clean = target.trim().replace(/\\/g, '/').replace(/^\.\//, '')
            const allFiles: WikiTreeNode[] = []
            const walk = (nodes: WikiTreeNode[]) => {
                for (const n of nodes) {
                    if (n.kind === 'file') allFiles.push(n)
                    else walk(n.children)
                }
            }
            walk(tree)

            const lower = clean.toLowerCase()
            const lowerMd = lower.endsWith('.md') ? lower : `${lower}.md`
            const found = allFiles.find((f) => {
                const fl = f.relPath.toLowerCase()
                const stem = (f.name || '').replace(/\.md$/i, '').toLowerCase()
                return (
                    fl === lower ||
                    fl === lowerMd ||
                    fl === `wiki/${lowerMd}` ||
                    stem === lower ||
                    (f.title || '').toLowerCase() === lower
                )
            })
            if (found) {
                void loadPage(found.relPath)
            } else {
                toast.warning(`${target} (${t('wiki:meta.broken')})`)
            }
        },
        [pageDetail, tree, loadPage, t]
    )

    const handleSwitchVault = async () => {
        try {
            const folder = await API.chooseLocalFolder()
            if (!folder || !onUpdateSettings) return
            await onUpdateSettings({ ...settings, aiWikiDir: folder })
            setSelectedPath('index.md')
            void loadOverview()
            void loadPage('index.md')
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
        }
    }

    const handleResetVault = async () => {
        if (!onUpdateSettings) return
        try {
            await onUpdateSettings({ ...settings, aiWikiDir: '' })
            setSelectedPath('index.md')
            void loadOverview()
            void loadPage('index.md')
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
        }
    }

    const handleSavePage = async (relPath: string, content: string) => {
        const updated = await API.wikiSavePage(relPath, content)
        setPageDetail(updated)
        await loadOverview()
    }

    const handleDeletePage = async (relPath: string) => {
        try {
            await API.wikiDeletePage(relPath)
            await loadOverview()
            void loadPage('index.md')
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
        }
    }

    const handleCreatePage = async () => {
        const slugClean = newSlug.trim().replace(/\.md$/i, '')
        const headingClean = newHeading.trim() || slugClean
        if (!slugClean) {
            toast.warning(t('wiki:viewer.newPageNamePlaceholder'))
            return
        }
        try {
            const relPath = `wiki/${newCategory}/${slugClean}.md`
            const today = new Date().toISOString().slice(0, 10)
            const initial = `---\ntitle: ${headingClean}\ncategory: ${newCategory}\ntags: []\nsources: []\nupdated: ${today}\n---\n\n# ${headingClean}\n\n`
            const created = await API.wikiSavePage(relPath, initial)
            setPageDetail(created)
            setSelectedPath(created.relPath)
            setNewPageOpen(false)
            setNewSlug('')
            setNewHeading('')
            await loadOverview()
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
        }
    }

    const handleIngested = (relPath: string, title: string, autoCompile: boolean) => {
        void loadOverview()
        void loadPage(relPath)
        if (autoCompile) {
            const prompt = `请阅读我刚刚归档到 Wiki 原始区的资料 \`${relPath}\`（标题：${title}），严格遵循 \`SCHEMA.md\` 规范完成编译入库：\n1. 先调用 \`wiki_index\` 了解现有目录与 \`SCHEMA.md\` 规范；\n2. 调用 \`wiki_read\` 精读 \`${relPath}\`；\n3. 根据内容新建或更新对应的 \`wiki/entities/\`、\`wiki/concepts/\`、\`wiki/runbooks/\` 或 \`wiki/summaries/\` 词条，补充 YAML frontmatter（包含 \`sources: [${relPath}]\`）与 \`[[双向链接]]\`；\n4. 同步更新 \`index.md\` 与 \`log.md\`。`
            dispatchAgentPrompt(prompt)
        }
    }

    const handleRunLint = async () => {
        if (lintLoading) return
        setLintLoading(true)
        setLintOpen(true)
        try {
            const report = await API.wikiLint()
            setLintReport(report)
        } catch (err) {
            toast.error(typeof err === 'string' ? err : String(err))
            setLintOpen(false)
        } finally {
            setLintLoading(false)
        }
    }

    const handleFixLintWithAgent = () => {
        setLintOpen(false)
        const prompt = `请对当前 LLM Wiki 知识库执行一次全面健康巡检（Lint）：\n1. 调用 \`wiki_lint\` 检查断链、孤立页、未入 \`index.md\` 的词条、陈旧索引链接以及尚未编译的 \`raw/\` 原始资料；\n2. 调用 \`wiki_index\` 核对 \`SCHEMA.md\` 与当前目录；\n3. 逐项修复发现的断链、漏编资料与 \`index.md\` 遗漏，并在 \`log.md\` 记录本次 lint 巡检摘要。`
        dispatchAgentPrompt(prompt)
    }

    return (
        <div className={s.page}>
            <div className={s.toolbar}>
                <div className={s.toolbarLeft}>
                    <Tooltip content={info?.vaultRoot || ''}>
                        <div className={s.vaultBadge}>
                            <Folder size={13} />
                            <span>
                                {info?.isCustomDir ? t('wiki:vault.custom') : t('wiki:vault.default')}
                                {info?.vaultRoot ? ` · ${info.vaultRoot}` : ''}
                            </span>
                        </div>
                    </Tooltip>
                    {info && (
                        <span className={s.statsText}>
                            {t('wiki:stats', {
                                wiki: info.wikiCount,
                                raw: info.rawCount,
                                links: info.linkCount,
                            })}
                        </span>
                    )}
                    {onUpdateSettings && (
                        <Button size="sm" variant="ghost" onClick={() => void handleSwitchVault()}>
                            {t('wiki:vault.switch')}
                        </Button>
                    )}
                    {info?.isCustomDir && onUpdateSettings && (
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<RotateCcw size={12} />}
                            onClick={() => void handleResetVault()}
                        >
                            {t('wiki:vault.reset')}
                        </Button>
                    )}
                </div>

                <div className={s.toolbarRight}>
                    <Segmented
                        size="sm"
                        value={viewMode}
                        onValueChange={(v) => setViewMode(v as 'docs' | 'graph')}
                        options={[
                            {
                                value: 'docs',
                                label: t('wiki:view.docs'),
                                icon: <BookOpen size={12} />,
                            },
                            {
                                value: 'graph',
                                label: t('wiki:view.graph'),
                                icon: <Network size={12} />,
                            },
                        ]}
                    />
                    <Button
                        size="sm"
                        variant="primary"
                        icon={<FilePlus2 size={13} />}
                        onClick={() => setIngestOpen(true)}
                    >
                        {t('wiki:actions.ingest')}
                    </Button>
                    <Button
                        size="sm"
                        icon={<Stethoscope size={13} />}
                        loading={lintLoading}
                        onClick={() => void handleRunLint()}
                    >
                        {t('wiki:actions.lint')}
                    </Button>
                    <Tooltip content={t('wiki:actions.rebuild')}>
                        <Button
                            size="sm"
                            icon={<RefreshCw size={13} />}
                            onClick={() =>
                                void API.wikiRebuildIndex()
                                    .then((res) => {
                                        setInfo(res)
                                        void loadOverview()
                                        if (viewMode === 'graph') void loadGraph()
                                        toast.success(t('wiki:actions.rebuildSuccess'))
                                    })
                                    .catch((err) => {
                                        toast.error(typeof err === 'string' ? err : String(err))
                                    })
                            }
                        />
                    </Tooltip>
                    <Tooltip content={t('wiki:vault.openFolder')}>
                        <Button
                            size="sm"
                            icon={<FolderOpen size={13} />}
                            onClick={() =>
                                void API.wikiOpenFolder().catch((err) => {
                                    toast.error(typeof err === 'string' ? err : String(err))
                                })
                            }
                        />
                    </Tooltip>
                </div>
            </div>

            <div className={s.body}>
                {viewMode === 'graph' ? (
                    <WikiGraphView
                        graph={graph}
                        active={active && viewMode === 'graph'}
                        onSelectNode={(rel) => {
                            setViewMode('docs')
                            void loadPage(rel)
                        }}
                    />
                ) : (
                    <>
                        <WikiTree
                            tree={tree}
                            selectedPath={selectedPath}
                            onSelect={(rel) => void loadPage(rel)}
                            onOpenNewPage={() => setNewPageOpen(true)}
                        />
                        <WikiViewer
                            page={pageDetail}
                            onSave={handleSavePage}
                            onDelete={handleDeletePage}
                            onWikiLinkClick={resolveAndNavigateLink}
                        />
                        {pageDetail && (
                            <WikiMetaPanel
                                page={pageDetail}
                                onNavigate={(rel) => void loadPage(rel)}
                            />
                        )}
                    </>
                )}
            </div>

            <WikiIngestModal
                open={ingestOpen}
                onClose={() => setIngestOpen(false)}
                onIngested={handleIngested}
            />

            <Modal
                title={t('wiki:viewer.newPageTitle')}
                open={newPageOpen}
                onOpenChange={(v) => { if (!v) setNewPageOpen(false) }}
                width={420}
                footer={
                    <Inline gap={8} justify="flex-end">
                        <Button variant="secondary" onClick={() => setNewPageOpen(false)}>
                            {t('common:cancel')}
                        </Button>
                        <Button variant="primary" onClick={() => void handleCreatePage()}>
                            {t('wiki:viewer.create')}
                        </Button>
                    </Inline>
                }
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div>
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                            {t('wiki:viewer.newPageCategory')}
                        </div>
                        <Select
                            style={{ width: '100%' }}
                            value={newCategory}
                            onValueChange={setNewCategory}
                            options={[
                                { value: 'entities', label: 'entities' },
                                { value: 'concepts', label: 'concepts' },
                                { value: 'runbooks', label: 'runbooks' },
                                { value: 'summaries', label: 'summaries' },
                            ]}
                        />
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                            {t('wiki:viewer.newPageName')}
                        </div>
                        <Input
                            value={newSlug}
                            onChange={(e) => setNewSlug(e.target.value)}
                            placeholder={t('wiki:viewer.newPageNamePlaceholder')}
                        />
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                            {t('wiki:viewer.newPageHeading')}
                        </div>
                        <Input
                            value={newHeading}
                            onChange={(e) => setNewHeading(e.target.value)}
                            placeholder={t('wiki:viewer.newPageHeadingPlaceholder')}
                        />
                    </div>
                </div>
            </Modal>
            <Modal
                title={t('wiki:actions.lint')}
                open={lintOpen}
                onOpenChange={(v) => { if (!v) setLintOpen(false) }}
                width={540}
                footer={
                    <Inline gap={8} justify="flex-end">
                        <Button onClick={() => setLintOpen(false)}>
                            {t('common:close', '关闭')}
                        </Button>
                        {settings.aiEnabled && (
                            <Button
                                variant="primary"
                                icon={<Sparkles size={13} />}
                                onClick={handleFixLintWithAgent}
                            >
                                {t('wiki:lint.fixWithAi', '交由 AI Agent 修复')}
                            </Button>
                        )}
                    </Inline>
                }
            >
                {lintLoading || !lintReport ? (
                    <div style={{ padding: '16px 0', color: 'var(--text-dim)', fontSize: 12.5 }}>
                        {t('wiki:lint.scanning', '正在检查知识库...')}
                    </div>
                ) : lintReport.brokenLinks.length === 0 &&
                  lintReport.orphanPages.length === 0 &&
                  lintReport.unindexedPages.length === 0 &&
                  lintReport.staleIndexLinks.length === 0 &&
                  lintReport.uncompiledRaws.length === 0 ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 0', color: 'var(--success, #10b981)' }}>
                        <CheckCircle2 size={16} />
                        <span>{t('wiki:lint.healthy', '知识库健康，未发现断链、孤立页或未编译资料。')}</span>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 380, overflowY: 'auto', fontSize: 12.5 }}>
                        {lintReport.brokenLinks.length > 0 && (
                            <div>
                                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                                    {t('wiki:lint.brokenLinks', '断链')} ({lintReport.brokenLinks.length})
                                </div>
                                {lintReport.brokenLinks.map((b, i) => (
                                    <div key={`${b.sourcePath}-${b.targetRaw}-${i}`} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 2 }}>
                                        <a onClick={() => { setLintOpen(false); setViewMode('docs'); void loadPage(b.sourcePath) }}>
                                            {b.sourcePath}
                                        </a>
                                        <Tag tone="red">{b.targetRaw}</Tag>
                                    </div>
                                ))}
                            </div>
                        )}
                        {([
                            ['orphanPages', t('wiki:lint.orphanPages', '孤立页')],
                            ['unindexedPages', t('wiki:lint.unindexedPages', '未入 index.md 词条')],
                            ['staleIndexLinks', t('wiki:lint.staleIndexLinks', 'index.md 陈旧链接')],
                            ['uncompiledRaws', t('wiki:lint.uncompiledRaws', '未编译原始资料')],
                        ] as const).map(([key, label]) => {
                            const list = lintReport[key]
                            if (list.length === 0) return null
                            return (
                                <div key={key}>
                                    <div style={{ fontWeight: 600, marginBottom: 4 }}>
                                        {label} ({list.length})
                                    </div>
                                    {list.map((p) => (
                                        <div key={p} style={{ marginBottom: 2 }}>
                                            <a onClick={() => { setLintOpen(false); setViewMode('docs'); void loadPage(p) }}>
                                                {p}
                                            </a>
                                        </div>
                                    ))}
                                </div>
                            )
                        })}
                    </div>
                )}
            </Modal>
        </div>
    )
}
