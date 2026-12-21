import { useEffect, useMemo, useRef, useState } from 'react'
import { Select, Tooltip, toast } from '@/components/ui'
import { ArrowUp, AtSign, Check, Compass, Folder, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ClientIcon from '@/components/ClientIcon'
import type { AgentMode, AiModelItem, SubAgentInfo } from '@/types'
import s from '../AgentPage.module.less'

interface Props {
    isHero?: boolean
    streaming: boolean
    mode: AgentMode
    onModeChange: (m: AgentMode) => void
    modelId: string
    onModelChange: (id: string) => void
    models: AiModelItem[]
    workspaceDir: string
    onPickWorkspace: () => void
    onClearWorkspace: () => void
    subagents: SubAgentInfo[]
    aiEnabled: boolean
    onSend: (text: string, mentions: string[]) => void
    onStop: () => void
    externalDraft?: string | null
    onExternalDraftConsumed?: () => void
}

const MENTION_EXTRACT_RE = /@((?:ssh|mysql|docker|k8s|redis|postgres|mongo):[^\s]+)/g

function getWorkspaceLeafName(dir: string): string {
    const parts = dir.trim().replace(/[\\/]+$/, '').split(/[\\/]/)
    return parts[parts.length - 1] || dir
}

interface MentionMatch {
    start: number
    end: number
    query: string
}

interface SlashCommand {
    id: 'plan'
    cmd: string
    mode: AgentMode
    title: string
}

function findTokenAtCaret(val: string, caret: number, trigger: '@' | '/'): MentionMatch | null {
    const before = val.slice(0, caret)
    const idx = before.lastIndexOf(trigger)
    if (idx < 0) return null
    if (idx > 0 && !/\s/.test(before[idx - 1])) return null
    const query = before.slice(idx + 1)
    if (/\s/.test(query)) return null
    return { start: idx, end: caret, query }
}

export default function Composer({
    isHero = false,
    streaming,
    mode,
    onModeChange,
    modelId,
    onModelChange,
    models,
    workspaceDir,
    onPickWorkspace,
    onClearWorkspace,
    subagents,
    aiEnabled,
    onSend,
    onStop,
    externalDraft,
    onExternalDraftConsumed,
}: Props) {
    const { t } = useTranslation('agent')
    const [text, setText] = useState('')
    const [mentionMatch, setMentionMatch] = useState<MentionMatch | null>(null)
    const [mentionIdx, setMentionIdx] = useState(0)
    const [slashMatch, setSlashMatch] = useState<MentionMatch | null>(null)
    const [slashIdx, setSlashIdx] = useState(0)
    const textareaRef = useRef<HTMLTextAreaElement>(null)

    const slashCommands: SlashCommand[] = useMemo(
        () => [
            {
                id: 'plan',
                cmd: '/plan',
                mode: 'planning',
                title: t('composer.planningTitle'),
            },
        ],
        [t]
    )

    const filteredSlashCmds = useMemo(() => {
        if (!slashMatch) return []
        const q = slashMatch.query.toLowerCase()
        if (!q) return slashCommands
        return slashCommands.filter((c) => c.id.includes(q) || c.cmd.slice(1).includes(q))
    }, [slashCommands, slashMatch])

    const enabledAgents = useMemo(
        () => subagents.filter((a) => a.enabled),
        [subagents]
    )

    const filteredAgents = useMemo(() => {
        if (!mentionMatch) return []
        const q = mentionMatch.query.toLowerCase()
        if (!q) return enabledAgents
        return enabledAgents.filter(
            (a) =>
                a.name.toLowerCase().includes(q) ||
                a.host.toLowerCase().includes(q) ||
                a.agentId.toLowerCase().includes(q)
        )
    }, [enabledAgents, mentionMatch])

    useEffect(() => {
        if (externalDraft) {
            setText(externalDraft)
            onExternalDraftConsumed?.()
            textareaRef.current?.focus()
        }
    }, [externalDraft, onExternalDraftConsumed])

    useEffect(() => {
        const el = textareaRef.current
        if (!el) return
        const minH = isHero ? 78 : 48
        const maxH = isHero ? 240 : 200
        el.style.height = 'auto'
        el.style.height = `${Math.min(maxH, Math.max(minH, el.scrollHeight))}px`
    }, [text, isHero])

    const updateMentionDetection = (val: string, caret: number | null) => {
        if (caret === null) {
            setMentionMatch(null)
            setSlashMatch(null)
            return
        }
        const m = findTokenAtCaret(val, caret, '@')
        const sl = m ? null : findTokenAtCaret(val, caret, '/')
        setMentionMatch(m)
        setMentionIdx(0)
        setSlashMatch(sl)
        setSlashIdx(0)
    }

    const selectSlashCommand = (item: SlashCommand) => {
        if (!slashMatch) return
        onModeChange(item.mode)
        toast.info(t('composer.planSelected'))
        const nextText = text.slice(0, slashMatch.start) + text.slice(slashMatch.end)
        const nextCaret = slashMatch.start
        setText(nextText)
        setSlashMatch(null)
        requestAnimationFrame(() => {
            const el = textareaRef.current
            if (el) {
                el.focus()
                el.setSelectionRange(nextCaret, nextCaret)
            }
        })
    }

    const insertMention = (agent: SubAgentInfo) => {
        if (!mentionMatch) return
        const token = `@${agent.agentId} `
        const nextText =
            text.slice(0, mentionMatch.start) + token + text.slice(mentionMatch.end)
        const nextCaret = mentionMatch.start + token.length
        setText(nextText)
        setMentionMatch(null)
        requestAnimationFrame(() => {
            const el = textareaRef.current
            if (el) {
                el.focus()
                el.setSelectionRange(nextCaret, nextCaret)
            }
        })
    }

    const startMention = () => {
        const el = textareaRef.current
        if (!el) return
        const before = text.slice(0, el.selectionStart)
        const prefix = before + (before && !/\s$/.test(before) ? ' @' : '@')
        const next = prefix + text.slice(el.selectionEnd)
        setText(next)
        updateMentionDetection(next, prefix.length)
        requestAnimationFrame(() => {
            el.focus()
            el.setSelectionRange(prefix.length, prefix.length)
        })
    }

    const submit = () => {
        const clean = text.trim()
        if (!clean || streaming || !aiEnabled) return
        const mentions: string[] = []
        let m: RegExpExecArray | null
        MENTION_EXTRACT_RE.lastIndex = 0
        while ((m = MENTION_EXTRACT_RE.exec(clean)) !== null) {
            if (!mentions.includes(m[1])) mentions.push(m[1])
        }
        setText('')
        setMentionMatch(null)
        setSlashMatch(null)
        onSend(clean, mentions)
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (slashMatch && filteredSlashCmds.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSlashIdx((i) => (i + 1) % filteredSlashCmds.length)
                return
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSlashIdx((i) => (i - 1 + filteredSlashCmds.length) % filteredSlashCmds.length)
                return
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
                e.preventDefault()
                selectSlashCommand(filteredSlashCmds[slashIdx] || filteredSlashCmds[0])
                return
            }
            if (e.key === 'Escape') {
                e.preventDefault()
                setSlashMatch(null)
                return
            }
        } else if (slashMatch && e.key === 'Escape') {
            e.preventDefault()
            setSlashMatch(null)
            return
        }

        if (mentionMatch && filteredAgents.length > 0) {
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setMentionIdx((i) => (i + 1) % filteredAgents.length)
                return
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault()
                setMentionIdx((i) => (i - 1 + filteredAgents.length) % filteredAgents.length)
                return
            }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
                e.preventDefault()
                insertMention(filteredAgents[mentionIdx] || filteredAgents[0])
                return
            }
            if (e.key === 'Escape') {
                e.preventDefault()
                setMentionMatch(null)
                return
            }
        } else if (mentionMatch && e.key === 'Escape') {
            e.preventDefault()
            setMentionMatch(null)
            return
        }

        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
        }
    }

    return (
        <div className={`${s.composerOuter}${isHero ? ' ' + s.composerOuterHero : ''}`}>
            <div className={`${s.composerBox}${isHero ? ' ' + s.composerBoxHero : ''}`}>
                {slashMatch && filteredSlashCmds.length > 0 && (
                    <div className={s.mentionMenu}>
                        <div className={s.mentionHead}>
                            {t('composer.slashHeader', '切换对话模式')}
                        </div>
                        {filteredSlashCmds.map((item, idx) => {
                            const isCurrent = mode === item.mode
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    className={`${s.mentionOption}${idx === slashIdx ? ' ' + s.selected : ''}`}
                                    onMouseDown={(e) => {
                                        e.preventDefault()
                                        selectSlashCommand(item)
                                    }}
                                >
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                        <Compass size={13} color="var(--accent)" />
                                        <strong>{item.cmd}</strong>
                                        <span className={s.subItemHost}>{item.title}</span>
                                    </span>
                                    {isCurrent && <Check size={13} color="var(--ok)" />}
                                </button>
                            )
                        })}
                    </div>
                )}

                {mentionMatch && (
                    <div className={s.mentionMenu}>
                        <div className={s.mentionHead}>
                            {enabledAgents.length > 0
                                ? t('composer.mentionHeader')
                                : t('composer.mentionEmpty')}
                        </div>
                        {filteredAgents.map((agent, idx) => (
                            <button
                                key={agent.agentId}
                                type="button"
                                className={`${s.mentionOption}${idx === mentionIdx ? ' ' + s.selected : ''}`}
                                onMouseDown={(e) => {
                                    e.preventDefault()
                                    insertMention(agent)
                                }}
                            >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <ClientIcon kind={(agent.kind as any) || 'ssh'} size={13} />
                                    <strong>{agent.name}</strong>
                                </span>
                                <span className={s.subItemHost}>
                                    {agent.user ? `${agent.user}@` : ''}{agent.host}{agent.port ? `:${agent.port}` : ''}
                                </span>
                            </button>
                        ))}
                    </div>
                )}

                <textarea
                    ref={textareaRef}
                    rows={1}
                    aria-label={t('composer.placeholderEnabled')}
                    onBlur={() => { setMentionMatch(null); setSlashMatch(null) }}
                    className={s.composerTextarea}
                    value={text}
                    placeholder={
                        aiEnabled
                            ? t('composer.placeholderEnabled')
                            : t('composer.placeholderDisabled')
                    }
                    onChange={(e) => {
                        const val = e.target.value
                        setText(val)
                        updateMentionDetection(val, e.target.selectionStart)
                    }}
                    onClick={(e) =>
                        updateMentionDetection(
                            e.currentTarget.value,
                            e.currentTarget.selectionStart
                        )
                    }
                    onKeyDown={handleKeyDown}
                />

                <div className={s.composerBar}>
                    <div className={s.composerLeft}>
                        <Tooltip content={t('composer.mentionHeader')}>
                            <button type="button" className={s.modeBtn} aria-label={t('composer.mentionHeader')} onClick={startMention}>
                                <AtSign size={16} />
                            </button>
                        </Tooltip>
                        {mode !== 'planning' && <Tooltip content={t('composer.planningTitle')}>
                            <button type="button" className={s.modeBtn} aria-label={t('composer.planningTitle')}
                                onClick={() => { onModeChange('planning'); textareaRef.current?.focus() }}>
                                <Compass size={16} />
                            </button>
                        </Tooltip>}
                        {mode === 'planning' && (
                            <span className={s.planPill} title={t('composer.planningTitle')}>
                                <Compass size={12} />
                                <span>Plan</span>
                                <button
                                    type="button"
                                    className={s.planPillClose}
                                    onClick={() => onModeChange('default')}
                                    title={t('common:close', '关闭')}
                                >
                                    <X size={11} />
                                </button>
                            </span>
                        )}
                        {workspaceDir ? (
                            <div className={s.workspaceWrap}>
                                <Tooltip content={workspaceDir}>
                                    <button
                                        type="button"
                                        className={`${s.workspaceBtn} ${s.bound}`}
                                        disabled={streaming}
                                        onClick={onPickWorkspace}
                                    >
                                        <Folder size={12} />
                                        <span className={s.workspaceName}>
                                            {getWorkspaceLeafName(workspaceDir)}
                                        </span>
                                    </button>
                                </Tooltip>
                                <button
                                    type="button"
                                    className={s.workspaceClearBtn}
                                    disabled={streaming}
                                    onClick={onClearWorkspace}
                                    title={t('composer.workspaceClearTip')}
                                >
                                    <X size={11} />
                                </button>
                            </div>
                        ) : (
                            <Tooltip content={t('composer.workspaceUnsetTip')}>
                                <button
                                    type="button"
                                    className={s.workspaceBtn}
                                    disabled={streaming}
                                    onClick={onPickWorkspace}
                                >
                                    <Folder size={12} />
                                    <span>{t('composer.workspaceUnset')}</span>
                                </button>
                            </Tooltip>
                        )}

                    </div>

                    <div className={s.composerRight}>
                        {models.length > 0 && (
                            <Select
                                size="sm"
                                value={modelId || models[0].id}
                                onValueChange={onModelChange}
                                style={{ width: 'clamp(108px, 23cqw, 200px)', fontSize: 12 }}
                                options={models.map((m) => ({
                                    value: m.id,
                                    label: m.name || m.model,
                                }))}
                            />
                        )}
                        {streaming ? (
                            <button
                                type="button"
                                className={`${s.sendBtn} ${s.stop}`}
                                onClick={onStop}
                                title={t('composer.stop')}
                            >
                                <Square size={12} fill="currentColor" />
                            </button>
                        ) : (
                            <button
                                type="button"
                                className={s.sendBtn}
                                disabled={!aiEnabled || !text.trim()}
                                onClick={submit}
                                title={t('composer.send')}
                            >
                                <ArrowUp size={15} />
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    )
}
