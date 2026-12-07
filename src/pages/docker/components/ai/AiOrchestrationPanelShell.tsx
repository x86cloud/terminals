import type { ReactNode } from 'react'
import { Button, Textarea, RadioGroup, Inline, Tooltip } from '@/components/ui'
import { RefreshCw, Sparkles, Square, X } from 'lucide-react'

interface AiOrchestrationPanelShellProps {
    title: string
    hasCustomYaml: boolean
    mode: 'create' | 'modify'
    onModeChange: (mode: 'create' | 'modify') => void
    modeModifyLabel: string
    modeCreateLabel: string
    generating: boolean
    loadingResources: boolean
    refreshResourcesTip: string
    onRefreshResources: () => void
    closeBtnTip: string
    onClose: () => void
    children: ReactNode
    promptLabel: string
    prompt: string
    onPromptChange: (value: string) => void
    promptPlaceholder: string
    streamingHint: string
    stopActionLabel: string
    generateActionLabel: string
    onStop: () => void
    onGenerate: () => void
}

export default function AiOrchestrationPanelShell({
    title,
    hasCustomYaml,
    mode,
    onModeChange,
    modeModifyLabel,
    modeCreateLabel,
    generating,
    loadingResources,
    refreshResourcesTip,
    onRefreshResources,
    closeBtnTip,
    onClose,
    children,
    promptLabel,
    prompt,
    onPromptChange,
    promptPlaceholder,
    streamingHint,
    stopActionLabel,
    generateActionLabel,
    onStop,
    onGenerate,
}: AiOrchestrationPanelShellProps) {
    return (
        <div
            style={{
                marginBottom: 10,
                padding: '12px 14px',
                background: 'var(--bg-2)',
                border: '1px solid var(--accent-soft, var(--border))',
                borderRadius: 8,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
            }}
        >
            {/* Header */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={14} color="var(--accent)" />
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                        {title}
                    </span>
                </div>

                <Inline gap={8} align="center">
                    {hasCustomYaml && (
                        <RadioGroup
                            size="sm"
                            variant="button"
                            value={mode}
                            onValueChange={onModeChange}
                            disabled={generating}
                            options={[
                                { label: modeModifyLabel, value: 'modify' },
                                { label: modeCreateLabel, value: 'create' },
                            ]}
                        />
                    )}
                    <Tooltip content={refreshResourcesTip}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={
                                <RefreshCw
                                    size={12}
                                    className={loadingResources ? 'animate-spin' : ''}
                                />
                            }
                            disabled={generating}
                            onClick={onRefreshResources}
                        />
                    </Tooltip>
                    <Tooltip content={closeBtnTip}>
                        <Button
                            size="sm"
                            variant="ghost"
                            icon={<X size={13} />}
                            disabled={generating}
                            onClick={onClose}
                        />
                    </Tooltip>
                </Inline>
            </div>

            {children}

            {/* Requirement Description */}
            <div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 4 }}>
                    {promptLabel}
                </div>
                <Textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => onPromptChange(e.target.value)}
                    disabled={generating}
                    placeholder={promptPlaceholder}
                    onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault()
                            onGenerate()
                        }
                    }}
                />
            </div>

            {/* Footer Action Bar */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                }}
            >
                <span style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                    {generating ? streamingHint : 'Ctrl + Enter'}
                </span>

                <Inline gap={8}>
                    {generating ? (
                        <Button
                            size="sm"
                            variant="danger"
                            icon={<Square size={12} />}
                            onClick={onStop}
                        >
                            {stopActionLabel}
                        </Button>
                    ) : (
                        <Button
                            size="sm"
                            variant="primary"
                            icon={<Sparkles size={12} />}
                            onClick={onGenerate}
                        >
                            {generateActionLabel}
                        </Button>
                    )}
                </Inline>
            </div>
        </div>
    )
}
