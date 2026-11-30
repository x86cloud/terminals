export interface WikiCatalogItem {
    rel_path: string
    title: string
    summary: string
    updated_at: number
}

export interface WikiNode {
    id: string
    name: string
    rel_path: string
    is_folder: boolean
    size?: number
    updated_at: number
    children?: WikiNode[] | null
}

export interface WikiInfo {
    vaultRoot: string
    isCustomDir: boolean
    wikiCount: number
    rawCount: number
    linkCount: number
    updatedAt: number
}

export interface WikiTreeNode {
    id: string
    name: string
    relPath: string
    kind: 'dir' | 'file' | (string & {})
    category: string
    title: string
    children: WikiTreeNode[]
}

export interface WikiLinkRef {
    relPath: string
    title: string
    raw: string
    broken: boolean
}

export interface WikiPageDetail {
    relPath: string
    title: string
    category: string
    tags: string[]
    sources: string[]
    updated: string
    content: string
    body: string
    readOnly: boolean
    outboundLinks: WikiLinkRef[]
    backlinks: WikiLinkRef[]
}

export interface WikiSearchHit {
    relPath: string
    title: string
    category: string
    tags: string[]
    snippet: string
}

export interface WikiGraphNode {
    id: string
    title: string
    category: string
    degree: number
}

export interface WikiGraphEdge {
    source: string
    target: string
    raw: string
    broken: boolean
}

export interface WikiGraphData {
    nodes: WikiGraphNode[]
    edges: WikiGraphEdge[]
}

export interface WikiBrokenLink {
    sourcePath: string
    targetRaw: string
}

export interface WikiLintReport {
    brokenLinks: WikiBrokenLink[]
    orphanPages: string[]
    unindexedPages: string[]
    staleIndexLinks: string[]
    uncompiledRaws: string[]
}

export interface WikiIngestResult {
    relPath: string
    title: string
    bytes: number
}
