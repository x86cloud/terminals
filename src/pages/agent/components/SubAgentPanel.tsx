import { useEffect, useMemo, useState } from 'react'
import { Button, Input, Popconfirm, Segmented, Switch, Tooltip } from '@/components/ui'
import { Check, Edit2, PanelRightClose, Plus, Search, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ClientIcon from '@/components/ClientIcon'
import type { AgentSessionRecord, ConnType, SubAgentInfo } from '@/types'
import s from '../AgentPage.module.less'

interface Props {
    subagents: SubAgentInfo[]
    onToggle: (agentId: string, enabled: boolean) => Promise<void>
    onCollapse: () => void
    conversations: AgentSessionRecord[]
    activeConvId: string | null
    onRefreshConversations: () => Promise<void>
    onSelectConversation: (id: string) => Promise<void>
    onRenameConversation: (id: string, title: string) => Promise<void>
    onDeleteConversation: (id: string) => Promise<void>
    onNewConversation: () => void
}

export default function SubAgentPanel({
    subagents,
    onToggle,
    onCollapse,
    conversations,
    activeConvId,
    onRefreshConversations,
    onSelectConversation,
    onRenameConversation,
    onDeleteConversation,
    onNewConversation,
}: Props) {
    const { t } = useTranslation(['agent', 'common'])
    const [tab, setTab] = useState<'agents' | 'history'>('agents')
    const [searchKw, setSearchKw] = useState('')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [draftTitle, setDraftTitle] = useState('')

    const enabledCount = subagents.filter((a) => a.enabled).length

    useEffect(() => {
        if (tab === 'history') {
            void onRefreshConversations()
        } else {
            setEditingId(null)
        }
    }, [tab, onRefreshConversations])

    const statusLabel = (status: string) =>
        t(`agent:subPanel.status.${status}`, { defaultValue: status })

    const formatRelTime = (ts: number): string => {
        if (!ts) return ''
        const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
        if (diffSec < 60) return t('agent:history.justNow')
        if (diffSec < 3600) return t('agent:history.minutesAgo', { count: Math.floor(diffSec / 60) })
        if (diffSec < 86400) return t('agent:history.hoursAgo', { count: Math.floor(diffSec / 3600) })
        return t('agent:history.daysAgo', { count: Math.floor(diffSec / 86400) })
    }

    const commitRename = async (id: string) => {
        const clean = draftTitle.trim()
        if (!clean) {
            setEditingId(null)
            return
        }
        await onRenameConversation(id, clean)
        setEditingId(null)
    }

    const filteredConversations = useMemo(() => {
        const kw = searchKw.trim().toLowerCase()
        if (!kw) return conversations
        return conversations.filter(
            (c) =>
                c.title.toLowerCase().includes(kw) ||
                (c.preview && c.preview.toLowerCase().includes(kw))
        )
    }, [conversations, searchKw])

    return (
        <aside className={s.subPanel}>
            <div className={s.subPanelHead}>
                <Segmented
                    size="sm"
                    value={tab}
                    onValueChange={(v) => setTab(v as 'agents' | 'history')}
                    options={[
                        {
                            value: 'agents',
                            label: `${t('agent:subPanel.title')} (${enabledCount}/${subagents.length})`,
                        },
                        {
                            value: 'history',
                            label: `${t('agent:history.button')} (${conversations.length})`,
                        },
                    ]}
                />
                <Tooltip content={t('agent:collapseSubPanelTip')}>
                    <Button
                        size="sm"
                        variant="ghost"
                        icon={<PanelRightClose size={14} />}
                        aria-label={t('agent:collapseSubPanelTip')}
                        onClick={onCollapse}
                    />
                </Tooltip>
            </div>

            {tab === 'agents' ? (
                <div className={s.subPanelBody}>
                    <div>
                        <div className={s.subSectionLabel}>{t('agent:subPanel.sectionConnected')}</div>
                        {subagents.length === 0 ? (
                            <div className={s.subEmptyHint}>{t('agent:subPanel.emptyConnected')}</div>
                        ) : (
                            <div className={s.subList}>
                                {subagents.map((agent) => (
                                    <div
                                        key={agent.agentId}
                                        className={`${s.subItem}${agent.enabled ? ' ' + s.enabled : ''}`}
                                    >
                                        <div className={s.subItemInfo}>
                                            <span style={{ marginTop: 2, flexShrink: 0 }}>
                                                <ClientIcon
                                                    kind={(agent.kind as ConnType) || 'ssh'}
                                                    size={14}
                                                />
                                            </span>
                                            <div className={s.subItemText}>
                                                <div className={s.subItemNameRow}>
                                                    <span
                                                        className={`${s.dot} ${s[agent.status] || s.idle}`}
                                                        title={statusLabel(agent.status)}
                                                    />
                                                    <span className={s.subItemName} title={agent.name}>
                                                        {agent.name}
                                                    </span>
                                                </div>
                                                <span
                                                    className={s.subItemHost}
                                                    title={agent.user ? `${agent.user}@${agent.host}:${agent.port}` : `${agent.host}${agent.port ? `:${agent.port}` : ''}`}
                                                >
                                                    {agent.user ? `${agent.user}@` : ''}{agent.host}{agent.port ? `:${agent.port}` : ''}
                                                </span>
                                                {agent.osInfo && (
                                                    <span className={s.subItemStatusText} title={agent.osInfo}>
                                                        {agent.osInfo}
                                                    </span>
                                                )}
                                                <span className={s.subItemStatusText}>
                                                    {agent.enabled
                                                        ? statusLabel(agent.status)
                                                        : t('agent:subPanel.unauthorized')}
                                                </span>
                                            </div>
                                        </div>

                                        <Switch
                                            size="sm"
                                            checked={agent.enabled}
                                            onCheckedChange={(checked) => void onToggle(agent.agentId, checked)}
                                        />
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            ) : (
                <div className={s.subPanelBody}>
                    <div className={s.historySidebarTop}>
                        <Input
                            size="sm"
                            allowClear
                            value={searchKw}
                            onChange={(e) => setSearchKw(e.target.value)}
                            prefix={<Search size={12} color="var(--text-dim)" />}
                            placeholder={t('agent:history.searchPlaceholder', '搜索历史对话...')}
                            style={{ flex: 1, minWidth: 0 }}
                        />
                        <Tooltip content={t('agent:newChatTip', '新建对话')}>
                            <Button
                                size="sm"
                                variant="primary"
                                icon={<Plus size={13} />}
                                onClick={onNewConversation}
                            />
                        </Tooltip>
                    </div>

                    <div className={s.historySidebarList}>
                        {filteredConversations.length === 0 ? (
                            <div className={s.subEmptyHint}>{t('agent:history.empty')}</div>
                        ) : (
                            filteredConversations.map((c) => {
                                const isEditing = editingId === c.id
                                return (
                                    <div
                                        key={c.id}
                                        className={`${s.historyItem}${c.id === activeConvId ? ' ' + s.active : ''}`}
                                        onClick={() => {
                                            if (isEditing) return
                                            void onSelectConversation(c.id)
                                        }}
                                    >
                                        <div className={s.historyMeta}>
                                            {isEditing ? (
                                                <Input
                                                    size="sm"
                                                    value={draftTitle}
                                                    autoFocus
                                                    onClick={(e) => e.stopPropagation()}
                                                    onValueChange={setDraftTitle}
                                                    onPressEnter={(e) => {
                                                        e.stopPropagation()
                                                        void commitRename(c.id)
                                                    }}
                                                />
                                            ) : (
                                                <>
                                                    <span className={s.historyTitle} title={c.title}>
                                                        {c.title}
                                                    </span>
                                                    <span className={s.historySub}>
                                                        {t('agent:history.countUnit', { count: c.messageCount })} · {formatRelTime(c.updatedAt)}
                                                        {c.preview ? ` · ${c.preview}` : ''}
                                                    </span>
                                                </>
                                            )}
                                        </div>

                                        <div
                                            className={s.historyBtns}
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            {isEditing ? (
                                                <>
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        icon={<Check size={12} />}
                                                        onClick={() => void commitRename(c.id)}
                                                    />
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        icon={<X size={12} />}
                                                        onClick={() => setEditingId(null)}
                                                    />
                                                </>
                                            ) : (
                                                <>
                                                    <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        icon={<Edit2 size={12} />}
                                                        onClick={() => {
                                                            setEditingId(c.id)
                                                            setDraftTitle(c.title)
                                                        }}
                                                    />
                                                    <Popconfirm
                                                        title={t('agent:history.deleteConfirm')}
                                                        confirmText={t('agent:history.deleteOk')}
                                                        cancelText={t('common:cancel')}
                                                        danger
                                                        onConfirm={() => onDeleteConversation(c.id)}
                                                    >
                                                        <Button
                                                            size="sm"
                                                            variant="danger-ghost"
                                                            icon={<Trash2 size={12} />}
                                                        />
                                                    </Popconfirm>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                )
                            })
                        )}
                    </div>
                </div>
            )}
        </aside>
    )
}
