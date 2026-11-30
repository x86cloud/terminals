import { invoke } from '@tauri-apps/api/core'
import type {
    AgentSessionRecord,
    AgentStatusInfo,
    ApprovalDecision,
    ChatSendRequest,
    ChatSendResult,
    ConversationDetail,
    SubAgentInfo,
    WikiGraphData,
    WikiInfo,
    WikiIngestResult,
    WikiLintReport,
    WikiPageDetail,
    WikiSearchHit,
    WikiTreeNode,
} from '../types'

export const agentWikiApi = {
    // 11. AI Agent (Multi-Layer Orchestration)
    agentGetStatus: (): Promise<AgentStatusInfo> =>
        invoke<AgentStatusInfo>('agent_get_status'),
    agentChatSend: (req: ChatSendRequest): Promise<ChatSendResult> =>
        invoke<ChatSendResult>('agent_chat_send', { req }),
    agentStop: (conversationId: string): Promise<void> =>
        invoke<void>('agent_stop', { conversationId }),
    agentApprovalRespond: (
        approvalId: string,
        decision: ApprovalDecision
    ): Promise<void> =>
        invoke<void>('agent_approval_respond', { approvalId, decision }),
    agentAskUserRespond: (askId: string, answers: any): Promise<void> =>
        invoke<void>('agent_ask_user_respond', { askId, answers }),
    agentListSubagents: (): Promise<SubAgentInfo[]> =>
        invoke<SubAgentInfo[]>('agent_list_subagents'),
    agentSetSubagentEnabled: (
        agentId: string,
        enabled: boolean
    ): Promise<SubAgentInfo[]> =>
        invoke<SubAgentInfo[]>('agent_set_subagent_enabled', { agentId, enabled }),
    agentListConversations: (): Promise<AgentSessionRecord[]> =>
        invoke<AgentSessionRecord[]>('agent_list_conversations'),
    agentGetConversation: (conversationId: string): Promise<ConversationDetail> =>
        invoke<ConversationDetail>('agent_get_conversation', { conversationId }),
    agentRenameConversation: (
        conversationId: string,
        title: string
    ): Promise<void> =>
        invoke<void>('agent_rename_conversation', { conversationId, title }),
    agentDeleteConversation: (conversationId: string): Promise<void> =>
        invoke<void>('agent_delete_conversation', { conversationId }),
    agentUpdateConversationWorkspace: (
        conversationId: string,
        workspaceDir: string
    ): Promise<void> =>
        invoke<void>('agent_update_conversation_workspace', {
            conversationId,
            workspaceDir,
        }),

    // 12. LLM Wiki Knowledge Base
    wikiGetInfo: (): Promise<WikiInfo> => invoke<WikiInfo>('wiki_get_info'),
    wikiListTree: (): Promise<WikiTreeNode[]> =>
        invoke<WikiTreeNode[]>('wiki_list_tree').then((r) => r || []),
    wikiReadPage: (relPath: string): Promise<WikiPageDetail> =>
        invoke<WikiPageDetail>('wiki_read_page', { relPath }),
    wikiSavePage: (relPath: string, content: string): Promise<WikiPageDetail> =>
        invoke<WikiPageDetail>('wiki_save_page', { relPath, content }),
    wikiDeletePage: (relPath: string): Promise<void> =>
        invoke<void>('wiki_delete_page', { relPath }),
    wikiSearch: (
        query: string,
        scope?: 'wiki' | 'raw' | 'all',
        limit?: number
    ): Promise<WikiSearchHit[]> =>
        invoke<WikiSearchHit[]>('wiki_search', { query, scope, limit }).then((r) => r || []),
    wikiGetGraph: (): Promise<WikiGraphData> =>
        invoke<WikiGraphData>('wiki_get_graph'),
    wikiIngestFile: (localPath: string): Promise<WikiIngestResult> =>
        invoke<WikiIngestResult>('wiki_ingest_file', { localPath }),
    wikiIngestUrl: (url: string): Promise<WikiIngestResult> =>
        invoke<WikiIngestResult>('wiki_ingest_url', { url }),
    wikiIngestText: (
        title: string,
        content: string,
        sourceLabel?: string
    ): Promise<WikiIngestResult> =>
        invoke<WikiIngestResult>('wiki_ingest_text', {
            title,
            content,
            sourceLabel,
        }),
    wikiLint: (): Promise<WikiLintReport> => invoke<WikiLintReport>('wiki_lint'),
    wikiRebuildIndex: (): Promise<WikiInfo> =>
        invoke<WikiInfo>('wiki_rebuild_index'),
    wikiOpenFolder: (): Promise<void> => invoke<void>('wiki_open_folder'),
}
