import { useEffect, useState, useCallback } from 'react'
import { Button } from '@/components/ui'
import { ArrowLeft, Palette, Terminal as TerminalIcon, Bot, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppSettings } from '@/types'
import { applyThemeMode, applyGlobalFont } from '@/utils/theme'
import AppearanceTab from '@/pages/setting/AppearanceTab'
import TerminalTab from '@/pages/setting/TerminalTab'
import AiAgentTab from '@/pages/setting/AiAgentTab'
import AboutTab from '@/pages/setting/AboutTab'
import s from '@/pages/setting/SettingsModal.module.less'

interface Props {
    open: boolean
    settings: AppSettings
    onClose: () => void
    onSave: (newSettings: AppSettings) => void
}

type SettingsTab = 'appearance' | 'terminal' | 'aiAgent' | 'about'

export default function SettingsModal({ open, settings, onClose, onSave }: Props) {
    const { t } = useTranslation('settings')
    const [activeTab, setActiveTab] = useState<SettingsTab>('appearance')

    useEffect(() => {
        if (!open) return
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose()
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
    }, [open, onClose])

    const persistSettings = useCallback(
        (partial: Partial<AppSettings>) => {
            onSave({ ...settings, ...partial })
        },
        [settings, onSave]
    )

    if (!open) return null

    const language = settings.language || 'system'
    const themeMode = settings.themeMode || 'light'
    const globalFontFamily = settings.globalFontFamily || 'system'
    const closeAction = settings.closeAction || 'ask'
    const tabWindowCloseAction = settings.tabWindowCloseAction || 'restore'

    const handleLanguageChange = (lang: 'system' | 'zh-CN' | 'en-US') => {
        persistSettings({ language: lang })
    }

    const handleThemeChange = (mode: 'light' | 'dark' | 'system') => {
        applyThemeMode(mode)
        persistSettings({ themeMode: mode })
    }

    const handleGlobalFontChange = (fontKey: string) => {
        applyGlobalFont(fontKey)
        persistSettings({ globalFontFamily: fontKey })
    }

    const handleCloseActionChange = (action: 'ask' | 'minimize' | 'quit') => {
        persistSettings({ closeAction: action })
    }

    const handleTabWindowCloseActionChange = (action: 'restore' | 'close') => {
        persistSettings({ tabWindowCloseAction: action })
    }

    const handleTerminalThemeChange = (terminalTheme: string) => {
        persistSettings({ terminalTheme })
    }

    const handleTerminalFontSizeChange = (size: number) => {
        persistSettings({ fontSize: String(size) })
    }

    const handleTerminalFontFamilyChange = (fontFamily: string) => {
        persistSettings({ fontFamily })
    }

    const handleAiAgentChange = (fields: Partial<AppSettings>) => {
        persistSettings(fields)
    }

    return (
        <div className={s.fullPane}>
            {/* 左侧 Sidebar 导航区 */}
            <div className={s.navSidebar}>
                <Button
                    variant="ghost"
                    icon={<ArrowLeft size={16} />}
                    onClick={onClose}
                    title={t('backToMainTip')}
                    style={{ width: '100%', justifyContent: 'flex-start', marginBottom: 12 }}
                >
                    {t('backToMain')}
                </Button>

                <div className={s.sidebarHeader}>
                    <span className={s.sidebarTitle}>{t('title')}</span>
                </div>

                <div className={s.navList}>
                    <Button
                        variant={activeTab === 'appearance' ? 'primary' : 'ghost'}
                        icon={<Palette size={15} />}
                        onClick={() => setActiveTab('appearance')}
                        style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', height: 36, marginBottom: 4 }}
                    >
                        {t('tabs.appearance')}
                    </Button>
                    <Button
                        variant={activeTab === 'terminal' ? 'primary' : 'ghost'}
                        icon={<TerminalIcon size={15} />}
                        onClick={() => setActiveTab('terminal')}
                        style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', height: 36, marginBottom: 4 }}
                    >
                        {t('tabs.terminal', '终端')}
                    </Button>
                    <Button
                        variant={activeTab === 'aiAgent' ? 'primary' : 'ghost'}
                        icon={<Bot size={15} />}
                        onClick={() => setActiveTab('aiAgent')}
                        style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', height: 36, marginBottom: 4 }}
                    >
                        {t('tabs.aiAgent')}
                    </Button>
                    <Button
                        variant={activeTab === 'about' ? 'primary' : 'ghost'}
                        icon={<Info size={15} />}
                        onClick={() => setActiveTab('about')}
                        style={{ width: '100%', justifyContent: 'flex-start', textAlign: 'left', height: 36, marginBottom: 4 }}
                    >
                        {t('tabs.about')}
                    </Button>
                </div>
            </div>

            {/* 右侧 Content 内容区 */}
            <div className={s.contentPanel}>
                {activeTab === 'appearance' && (
                    <AppearanceTab
                        themeMode={themeMode}
                        globalFontFamily={globalFontFamily}
                        closeAction={closeAction}
                        tabWindowCloseAction={tabWindowCloseAction}
                        language={language}
                        onThemeChange={handleThemeChange}
                        onGlobalFontChange={handleGlobalFontChange}
                        onCloseActionChange={handleCloseActionChange}
                        onTabWindowCloseActionChange={handleTabWindowCloseActionChange}
                        onLanguageChange={handleLanguageChange}
                    />
                )}

                {activeTab === 'terminal' && (
                    <TerminalTab
                        terminalTheme={settings.terminalTheme || 'auto'}
                        fontSize={Number(settings.fontSize) || 14}
                        fontFamily={settings.fontFamily || 'Consolas'}
                        onTerminalThemeChange={handleTerminalThemeChange}
                        onFontSizeChange={handleTerminalFontSizeChange}
                        onFontFamilyChange={handleTerminalFontFamilyChange}
                    />
                )}

                {activeTab === 'aiAgent' && (
                    <AiAgentTab
                        aiEnabled={!!settings.aiEnabled}
                        aiBaseUrl={settings.aiBaseUrl || 'https://api.deepseek.com'}
                        aiApiKey={settings.aiApiKey || ''}
                        aiModel={settings.aiModel || 'deepseek-v4-flash'}
                        aiModels={settings.aiModels || []}
                        activeModelId={settings.activeModelId || ''}
                        aiTemperature={settings.aiTemperature ?? 0.7}
                        aiModelContextTokens={settings.aiModelContextTokens || 65536}
                        aiEnableMultimodal={!!settings.aiEnableMultimodal}
                        aiEnableThinking={!!settings.aiEnableThinking}
                        aiReasoningEffort={settings.aiReasoningEffort || 'medium'}
                        aiSubAgentModelId={settings.aiSubAgentModelId || ''}
                        aiSystemPrompt={settings.aiSystemPrompt || ''}
                        onChange={handleAiAgentChange}
                    />
                )}

                {activeTab === 'about' && <AboutTab />}
            </div>
        </div>
    )
}
