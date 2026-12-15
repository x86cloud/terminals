import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Button, Spin, Tooltip, toast } from '@/components/ui'
import { PanelRightOpen, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppSettings } from '@/types'
import { API } from '@/api'
import { useSession } from '@/contexts/SessionContext'
import Composer from './components/Composer'
import HistoryDropdown from './components/HistoryDropdown'
import SubAgentPanel from './components/SubAgentPanel'
import { useAgentStream } from './useAgentStream'
import s from './AgentPage.module.less'

const MessageList = lazy(() => import('./components/MessageList'))

interface Props {
    settings: AppSettings
    onOpenSettings?: () => void
    onAwaitingApprovalChange?: (waiting: boolean) => void
    active?: boolean
}

export default function AgentPage({
    settings,
    onOpenSettings,
    onAwaitingApprovalChange,
    active = true,
}: Props) {
    const { t } = useTranslation('agent')
    const { consumePendingAgentPrompt } = useSession()
    const {
        conversationId,
        turns,
        streaming,
        mode,
        setMode,
        modelId,
        setModelId,
        workspaceDir,
        updateWorkspaceDir,
        subagents,
        conversations,
        refreshConversations,
        sendMessage,
        stopRun,
        respondApproval,
        respondAskUser,
        toggleSubagent,
        newConversation,
        loadConversation,
        renameConversation,
        deleteConversation,
        retryFromTurn,
    } = useAgentStream(settings, onAwaitingApprovalChange, active)

    const [draft, setDraft] = useState<string | null>(null)
    const [panelOpen, setPanelOpen] = useState(true)

    const tryConsumeDispatchedPrompt = useCallback(() => {
        const prompt = consumePendingAgentPrompt()
        if (!prompt) return
        if (streaming) {
            setDraft(prompt)
            toast.info('当前对话仍在执行中，指令已填入输入框')
            return
        }
        void sendMessage(prompt)
    }, [consumePendingAgentPrompt, streaming, sendMessage])

    useEffect(() => {
        tryConsumeDispatchedPrompt()
    }, [tryConsumeDispatchedPrompt])

    useEffect(() => {
        const handler = () => tryConsumeDispatchedPrompt()
        window.addEventListener('agent:dispatch-prompt', handler)
        return () => window.removeEventListener('agent:dispatch-prompt', handler)
    }, [tryConsumeDispatchedPrompt])

    const handleSelectStarter = useCallback((prompt: string) => {
        setDraft(prompt)
    }, [])

    const handlePickWorkspace = useCallback(async () => {
        if (streaming) return
        try {
            const picked = await API.chooseLocalFolder()
            if (!picked) return
            await updateWorkspaceDir(picked)
        } catch (err) {
            toast.error(typeof err === 'string' ? err : err instanceof Error ? err.message : String(err))
        }
    }, [streaming, updateWorkspaceDir])

    const handleClearWorkspace = useCallback(() => {
        if (streaming) return
        void updateWorkspaceDir('')
    }, [streaming, updateWorkspaceDir])

    const isEmpty = turns.length === 0

    return (
        <div
            className={s.page}
            onContextMenu={(e) => {
                const target = e.target as HTMLElement | null
                if (
                    target &&
                    (target.tagName === 'TEXTAREA' ||
                        target.tagName === 'INPUT' ||
                        target.isContentEditable)
                ) {
                    return
                }
                e.preventDefault()
            }}
        >
            <div className={s.body}>
                <div className={s.chatColumn}>
                    <div className={s.floatingToolbar}>
                        <HistoryDropdown
                            conversations={conversations}
                            activeId={conversationId}
                            onRefresh={refreshConversations}
                            onSelect={loadConversation}
                            onRename={renameConversation}
                            onDelete={deleteConversation}
                        />
                        <Tooltip content={t('newChatTip', '新建对话')}>
                            <Button
                                size="sm"
                                variant="ghost"
                                icon={<Plus size={14} />}
                                onClick={newConversation}
                            >
                                {t('newChat', '新对话')}
                            </Button>
                        </Tooltip>
                        {!panelOpen && (
                            <Tooltip content={t('expandSubPanelTip', '展开子 Agent 栏')}>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={<PanelRightOpen size={14} />}
                                    onClick={() => setPanelOpen(true)}
                                />
                            </Tooltip>
                        )}
                    </div>

                    {!settings.aiEnabled && (
                        <div style={{ padding: '8px 16px 0' }}>
                            <div className={s.turnError} style={{ maxWidth: 760, margin: '0 auto' }}>
                                <span>{t('aiDisabledBanner')}</span>
                                {onOpenSettings && (
                                    <Button size="sm" variant="link" onClick={onOpenSettings}>
                                        {t('goToSettings', '前往设置')}
                                    </Button>
                                )}
                            </div>
                        </div>
                    )}

                    {isEmpty ? (
                        <div className={s.heroContainer}>
                            <div className={s.heroContent}>
                                <div className={s.heroComposerWrap}>
                                    <Composer
                                        isHero={true}
                                        streaming={streaming}
                                        mode={mode}
                                        onModeChange={setMode}
                                        modelId={modelId}
                                        onModelChange={setModelId}
                                        models={settings.aiModels || []}
                                        workspaceDir={workspaceDir}
                                        onPickWorkspace={() => void handlePickWorkspace()}
                                        onClearWorkspace={handleClearWorkspace}
                                        subagents={subagents}
                                        aiEnabled={!!settings.aiEnabled}
                                        onSend={(txt, mentions) => void sendMessage(txt, mentions)}
                                        onStop={() => void stopRun()}
                                        externalDraft={draft}
                                        onExternalDraftConsumed={() => setDraft(null)}
                                    />
                                </div>
                            </div>
                        </div>
                    ) : (
                        <>
                            <Suspense
                                fallback={
                                    <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Spin />
                                    </div>
                                }
                            >
                                <MessageList
                                    turns={turns}
                                    streaming={streaming}
                                    active={active}
                                    onSelectStarter={handleSelectStarter}
                                    onRespondApproval={respondApproval}
                                    onRespondAskUser={respondAskUser}
                                    onRetryTurn={retryFromTurn}
                                />
                            </Suspense>

                            <Composer
                                streaming={streaming}
                                mode={mode}
                                onModeChange={setMode}
                                modelId={modelId}
                                onModelChange={setModelId}
                                models={settings.aiModels || []}
                                workspaceDir={workspaceDir}
                                onPickWorkspace={() => void handlePickWorkspace()}
                                onClearWorkspace={handleClearWorkspace}
                                subagents={subagents}
                                aiEnabled={!!settings.aiEnabled}
                                onSend={(txt, mentions) => void sendMessage(txt, mentions)}
                                onStop={() => void stopRun()}
                                externalDraft={draft}
                                onExternalDraftConsumed={() => setDraft(null)}
                            />
                        </>
                    )}
                </div>

                {panelOpen && (
                    <SubAgentPanel
                        subagents={subagents}
                        onToggle={toggleSubagent}
                        onCollapse={() => setPanelOpen(false)}
                    />
                )}
            </div>
        </div>
    )
}
