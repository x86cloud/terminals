import { useEffect, useState, useCallback } from 'react'
import { ArrowLeft, Palette, Terminal as TerminalIcon, Bot, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AppSettings } from '@/types'
import { applyThemeMode, applyAccentColor, applyGlobalFont } from '@/utils/theme'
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
    const accentColor = settings.accentColor || 'blue'
    const globalFontFamily = settings.globalFontFamily || 'system'
    const closeAction = settings.closeAction || 'ask'
    const tabWindowCloseAction = settings.tabWindowCloseAction || 'restore'

    const handleLanguageChange = (lang: 'system' | 'zh-CN' | 'en-US') => {
        persistSettings({ language: lang })
    }

    const handleThemeChange = (mode: 'light' | 'dark' | 'system') => {
        applyThemeMode(mode, accentColor)
        persistSettings({ themeMode: mode })
    }

    const handleAccentColorChange = (accentKey: string) => {
        applyAccentColor(accentKey)
        persistSettings({ accentColor: accentKey })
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

    const navItems: Array<{ key: SettingsTab; label: string; icon: React.ReactNode }> = [
        { key: 'appearance', label: t('tabs.appearance'), icon: <Palette size={15} /> },
        { key: 'terminal', label: t('tabs.terminal', '终端'), icon: <TerminalIcon size={15} /> },
        { key: 'aiAgent', label: t('tabs.aiAgent'), icon: <Bot size={15} /> },
        { key: 'about', label: t('tabs.about'), icon: <Info size={15} /> },
    ]

    return (
        <div className={s.fullPane}>
            {/* 左侧 Sidebar 导航区 */}
            <div className={s.navSidebar}>
                <button
                    type="button"
                    className={s.backBtn}
                    onClick={onClose}
                    title={t('backToMainTip')}
                >
                    <ArrowLeft size={15} />
                    <span>{t('backToMain')}</span>
                </button>

                <div className={s.sidebarHeader}>
                    <span className={s.sidebarTitle}>{t('title')}</span>
                </div>

                <div className={s.navList}>
                    {navItems.map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            className={`${s.navItem} ${activeTab === item.key ? s.active : ''}`}
                            onClick={() => setActiveTab(item.key)}
                        >
                            {item.icon}
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* 右侧 Content 内容区 */}
            <div className={s.contentPanel}>
                <div className={s.contentInner}>
                    {activeTab === 'appearance' && (
                        <AppearanceTab
                            themeMode={themeMode}
                            accentColor={accentColor}
                            globalFontFamily={globalFontFamily}
                            closeAction={closeAction}
                            tabWindowCloseAction={tabWindowCloseAction}
                            language={language}
                            onThemeChange={handleThemeChange}
                            onAccentColorChange={handleAccentColorChange}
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

                    {activeTab === 'about' && (
                        <AboutTab
                            autoCheck={settings.checkUpdatesOnStartup !== false}
                            onAutoCheckChange={checkUpdatesOnStartup => persistSettings({ checkUpdatesOnStartup })}
                        />
                    )}
                </div>
            </div>
        </div>
    )
}
