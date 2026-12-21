export interface ToolCallItem {
    id: string
    name: string
    args: string
}

export interface ProcessStep {
    id: string
    type: 'think' | 'tool'
    title: string
    summary?: string
    content: string
    timestamp: number
    duration_ms?: number
    status?: 'running' | 'completed' | 'failed'
}

export interface FrontendMessage {
    role: 'user' | 'assistant' | 'system' | 'tool' | (string & {})
    content: string
    reasoningContent?: string
    toolCalls?: any[]
}

export interface AiMessage {
    role: 'system' | 'user' | 'assistant' | 'tool'
    content: string
    reasoning_content?: string
    process_steps?: ProcessStep[]
    images?: string[]
    tool_calls?: ToolCallItem[]
    tool_call_id?: string
    name?: string
    timestamp?: number
    plan?: AgentPlan
    plan_summary?: string
}

// ===================== xAgent 2.0 Workbench Types =====================

export interface AgentSessionItem {
    id: string
    title: string
    workspace?: string
    createdAt?: number
    created_at?: number
    updatedAt?: number
    updated_at?: number
}

export interface AgentSkillItem {
    name: string
    description: string
    instructions: string
    tools?: string[]
    context?: string
    path?: string
}

export interface AgentPlanStep {
    id: string
    action: string
    tool_name?: string
    args?: any
    description: string
    depends_on?: string[]
    expected_out?: string
    exempted?: boolean
    status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
    duration_ms?: number
    error?: string
    output?: any
    verdict?: string
}

export interface AgentPlan {
    id: string
    session_id: string
    objective: string
    content: string
    file_path?: string
    status?: 'proposed' | 'approved' | 'rejected' | 'expired'
    is_update?: boolean
    steps?: AgentPlanStep[]
    risk_level?: 'low' | 'medium' | 'high'
    need_confirm?: boolean
    executing?: boolean
    summary?: string
    reasoning_content?: string
    created_at: number
}

export interface AgentApprovalRequest {
    confirm_id: string
    session_id?: string
    trace_id?: string
    tool_name: string
    action: string
    description: string
    arguments: string
    risk_level: string
    created_at?: number
}

export interface AgentAskRequest {
    ask_id: string
    session_id: string
    trace_id?: string
    question: string
    options?: string[]
    created_at?: number
}

export interface AgentHitlConfirmRequest {
    confirm_id: string
    session_id: string
    trace_id?: string
    tool_name: string
    tool_desc: string
    input: string
    risk_detail: string
    created_at?: number
}

export interface AgentStatusInfo {
    enabled: boolean
    orchestrationMode: string
    activeModelId: string
    activeModelName: string
    activeModel: string
    subAgentModelId: string
    hasApiKey: boolean
}

export type AgentMode = 'planning' | 'default'
export type ApprovalDecision = 'allow' | 'deny' | 'always'

export interface StepNode {
    id: string
    runId: string
    parentRunId?: string | null
    agentId: string
    kind:
        | 'thought'
        | 'tool'
        | 'exec'
        | 'approval'
        | 'ask_user'
        | 'plan'
        | 'subagent_run'
        | 'content'
        | (string & {})
    title: string
    status: 'running' | 'completed' | 'failed' | 'cancelled' | 'waiting' | (string & {})
    data: Record<string, any>
    durationMs: number
    children: StepNode[]
}

export interface PlanChecklistItem {
    id: string
    title: string
    status: 'pending' | 'in_progress' | 'done' | 'failed' | (string & {})
}

export interface SubAgentInfo {
    agentId: string
    sessionId: string
    kind: 'ssh' | (string & {})
    name: string
    user: string
    host: string
    port: number
    osInfo: string
    enabled: boolean
    status: 'idle' | 'running' | 'awaiting_approval' | 'offline' | (string & {})
}

export interface AgentSessionRecord {
    id: string
    title: string
    modelId: string
    mode: AgentMode | (string & {})
    webSearch: boolean
    useKnowledge: boolean
    workspaceDir?: string
    createdAt: number
    updatedAt: number
    messageCount: number
    preview: string
}

export interface AgentMessageRecord {
    id: string
    sessionId: string
    role: 'user' | 'assistant' | (string & {})
    content: string
    images?: string[]
    reasoningContent: string
    steps: StepNode[]
    createdAt: number
}

export interface ConversationDetail {
    session: AgentSessionRecord
    messages: AgentMessageRecord[]
}

export interface ChatSendRequest {
    conversationId?: string | null
    text: string
    images?: string[]
    modelId?: string | null
    mode?: AgentMode
    workspaceDir?: string | null
    mentions?: string[]
}

export interface ChatSendResult {
    conversationId: string
    runId: string
}

export interface AgentEventEnvelope {
    type: string
    conversationId: string
    runId: string
    parentRunId?: string | null
    agentId: string
    ts: number
    payload: Record<string, any>
}
