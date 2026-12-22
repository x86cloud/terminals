export interface AiModelItem {
    id: string
    name: string
    model: string
    baseUrl: string
    apiKey: string
    contextTokens: number
    temperature?: number
    enableMultimodal?: boolean
}

export interface AppSettings {
    themeMode: 'light' | 'dark' | 'system'
    terminalTheme?: string
    fontFamily: string
    fontSize: string
    autoConnect: boolean
    dbDefaultLimit: string
    globalFontFamily?: string
    aiEnabled?: boolean
    aiBaseUrl?: string
    aiApiKey?: string
    aiModel?: string
    aiModels?: AiModelItem[]
    activeModelId?: string
    aiTemperature?: number
    aiModelContextTokens?: number
    aiContextCompressRatio?: number
    aiMaxContextTokens?: number
    aiCompressionStrategy?: 'none' | 'summary' | 'sliding'
    aiEnableMultimodal?: boolean
    aiSystemPrompt?: string
    aiWorkspaceDir?: string
    aiWikiDir?: string
    aiEnableWebSearch?: boolean
    aiEnablePermissionGuard?: boolean
    aiBlockHighRiskCommands?: boolean
    aiEnableThinking?: boolean
    aiReasoningEffort?: 'none' | 'low' | 'medium' | 'high'
    aiEnableVerifier?: boolean
    aiMaxParallel?: number
    aiSubAgentModelId?: string
    mcpServerEnabled?: boolean
    mcpServerPort?: number
    mcpServerHost?: string
    closeAction?: 'ask' | 'minimize' | 'quit'
    tabWindowCloseAction?: 'restore' | 'close'
    checkUpdatesOnStartup?: boolean
    language?: 'system' | 'zh-CN' | 'en-US'
    accentColor?: string
}

export interface McpServerStatus {
    running: boolean
    host: string
    port: number
    endpoint: string
    toolsCount: number
    sessionsCount: number
    uptimeSeconds: number
}

export interface McpSessionInfo {
    id: string
    remoteAddr: string
    userAgent: string
    connectedAt: string
    lastActiveAt: string
}

export interface McpToolItem {
    name: string
    description?: string
    inputSchema: Record<string, any> | null
}

export interface AppVersionInfo {
    version: string
    gitCommit: string
    buildDate: string
    runtime: string
    platform: string
}

export interface UpdateCheckResult {
    currentVersion: string
    latestVersion: string
    hasUpdate: boolean
    releaseUrl: string
    repoUrl: string
    checkedAt: string
    publishedAt: string | null
    releaseNotes: string
}
