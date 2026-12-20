import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Select } from '@/components/ui'
import { useTheme } from '@/contexts/ThemeContext'
import { ACCENT_PRESETS } from '@/utils/theme'
import a from './AppearanceTab.module.less'

interface AppearanceTabProps {
    themeMode: 'light' | 'dark' | 'system'
    accentColor?: string
    globalFontFamily: string
    closeAction?: 'ask' | 'minimize' | 'quit'
    tabWindowCloseAction?: 'restore' | 'close'
    language?: 'system' | 'zh-CN' | 'en-US'
    onThemeChange: (mode: 'light' | 'dark' | 'system') => void
    onAccentColorChange?: (accentKey: string) => void
    onGlobalFontChange: (fontKey: string) => void
    onCloseActionChange: (action: 'ask' | 'minimize' | 'quit') => void
    onTabWindowCloseActionChange?: (action: 'restore' | 'close') => void
    onLanguageChange?: (lang: 'system' | 'zh-CN' | 'en-US') => void
}

export default function AppearanceTab({
    themeMode,
    accentColor = 'blue',
    globalFontFamily,
    closeAction = 'ask',
    tabWindowCloseAction = 'restore',
    language = 'system',
    onThemeChange,
    onAccentColorChange,
    onGlobalFontChange,
    onCloseActionChange,
    onTabWindowCloseActionChange,
    onLanguageChange,
}: AppearanceTabProps) {
    const { t } = useTranslation('settings')
    const { isDark } = useTheme()

    const themeOptions: Array<{
        key: 'light' | 'dark' | 'system'
        label: string
        sub: string
    }> = [
        {
            key: 'light',
            label: t('appearance.themeCards.light', '浅色'),
            sub: t('appearance.themeCards.lightSub', '通透明亮'),
        },
        {
            key: 'dark',
            label: t('appearance.themeCards.dark', '深色'),
            sub: t('appearance.themeCards.darkSub', '专注护眼'),
        },
        {
            key: 'system',
            label: t('appearance.themeCards.system', '跟随系统'),
            sub: t('appearance.themeCards.systemSub', '自动切换'),
        },
    ]

    return (
        <div className={a.root}>
            <div className={a.sectionHeader}>
                <div className={a.sectionTitle}>{t('appearance.sectionTitle')}</div>
                <div className={a.sectionDesc}>{t('appearance.sectionDesc')}</div>
            </div>

            <div className={a.card}>
                {/* 可视化主题模式选择 */}
                <div className={`${a.settingRow} ${a.vertical}`}>
                    <div className={a.labelInfo}>
                        <div className={a.rowTitle}>{t('appearance.themeTitle')}</div>
                        <div className={a.rowSub}>{t('appearance.themeDesc')}</div>
                    </div>
                    <div className={a.themeGrid}>
                        {themeOptions.map((opt) => {
                            const active = themeMode === opt.key
                            return (
                                <button
                                    key={opt.key}
                                    type="button"
                                    className={`${a.themeCard} ${active ? a.active : ''}`}
                                    onClick={() => onThemeChange(opt.key)}
                                >
                                    {opt.key === 'system' ? (
                                        <div className={`${a.themePreview} ${a.systemPreview}`}>
                                            <div className={a.previewHalfLight}>
                                                <div className={`${a.sysCardBlock} ${a.lightBlock}`}>
                                                    <div className={`${a.sysLine} ${a.accent}`} />
                                                    <div className={a.sysLine} />
                                                </div>
                                            </div>
                                            <div className={a.previewHalfDark}>
                                                <div className={`${a.sysCardBlock} ${a.darkBlock}`}>
                                                    <div className={`${a.sysLine} ${a.accent}`} />
                                                    <div className={`${a.sysLine} ${a.dark}`} />
                                                </div>
                                            </div>
                                        </div>
                                    ) : (
                                        <div
                                            className={`${a.themePreview} ${
                                                opt.key === 'dark' ? a.darkPreview : ''
                                            }`}
                                        >
                                            <div className={a.miniSidebar}>
                                                <div className={a.miniBar} />
                                                <div className={`${a.miniBar} ${a.short}`} />
                                            </div>
                                            <div className={a.miniCanvas}>
                                                <div className={`${a.miniLine} ${a.accent}`} />
                                                <div className={a.miniLine} />
                                            </div>
                                        </div>
                                    )}
                                    <div className={a.themeMeta}>
                                        <div>
                                            <div className={a.themeName}>{opt.label}</div>
                                            <div className={a.themeSub}>{opt.sub}</div>
                                        </div>
                                        {active && (
                                            <span className={a.themeCheck}>
                                                <Check size={11} strokeWidth={2.5} />
                                            </span>
                                        )}
                                    </div>
                                </button>
                            )
                        })}
                    </div>
                </div>

                {/* 主题强调色选择器 */}
                {onAccentColorChange && (
                    <div className={`${a.settingRow} ${a.vertical}`}>
                        <div className={a.labelInfo}>
                            <div className={a.rowTitle}>{t('appearance.accentTitle', '主题强调色')}</div>
                            <div className={a.rowSub}>
                                {t('appearance.accentDesc', '自定义按钮、激活态与高亮指示的主色调')}
                            </div>
                        </div>
                        <div className={a.accentGrid}>
                            {ACCENT_PRESETS.map((preset) => {
                                const active = accentColor === preset.key
                                const swatchColor = isDark ? preset.dark : preset.light
                                return (
                                    <button
                                        key={preset.key}
                                        type="button"
                                        className={`${a.accentChip} ${active ? a.active : ''}`}
                                        onClick={() => onAccentColorChange(preset.key)}
                                    >
                                        <span
                                            className={a.accentSwatch}
                                            style={{ background: swatchColor }}
                                        >
                                            {active && <Check size={10} strokeWidth={3} />}
                                        </span>
                                        <span className={a.accentLabel}>
                                            {t(`appearance.accents.${preset.key}`, preset.key)}
                                        </span>
                                    </button>
                                )
                            })}
                        </div>
                    </div>
                )}

                {onLanguageChange && (
                    <div className={a.settingRow}>
                        <div className={a.labelInfo}>
                            <div className={a.rowTitle}>{t('appearance.languageTitle')}</div>
                            <div className={a.rowSub}>{t('appearance.languageDesc')}</div>
                        </div>
                        <Select
                            value={language}
                            onValueChange={onLanguageChange}
                            className={a.controlSelect}
                            style={{ width: 220 }}
                            options={[
                                { label: t('options.lang.system'), value: 'system' },
                                { label: t('options.lang.zhCN'), value: 'zh-CN' },
                                { label: t('options.lang.enUS'), value: 'en-US' },
                            ]}
                        />
                    </div>
                )}

                <div className={a.settingRow}>
                    <div className={a.labelInfo}>
                        <div className={a.rowTitle}>{t('appearance.fontTitle')}</div>
                        <div className={a.rowSub}>{t('appearance.fontDesc')}</div>
                    </div>
                    <Select
                        value={globalFontFamily}
                        onValueChange={onGlobalFontChange}
                        className={a.controlSelect}
                        style={{ width: 220 }}
                        options={[
                            { label: t('options.fonts.system'), value: 'system' },
                            { label: t('options.fonts.msyh'), value: 'msyh' },
                            { label: t('options.fonts.segoe'), value: 'segoe' },
                            { label: t('options.fonts.inter'), value: 'inter' },
                            { label: t('options.fonts.harmony'), value: 'harmony' },
                            { label: t('options.fonts.mono'), value: 'mono' },
                        ]}
                    />
                </div>
            </div>

            <div className={a.sectionHeader}>
                <div className={a.sectionTitle}>{t('appearance.windowSectionTitle')}</div>
                <div className={a.sectionDesc}>{t('appearance.windowSectionDesc')}</div>
            </div>

            <div className={a.card}>
                <div className={a.settingRow}>
                    <div className={a.labelInfo}>
                        <div className={a.rowTitle}>{t('appearance.closeActionTitle')}</div>
                        <div className={a.rowSub}>{t('appearance.closeActionDesc')}</div>
                    </div>
                    <Select
                        value={closeAction}
                        onValueChange={onCloseActionChange}
                        className={a.controlSelect}
                        style={{ width: 220 }}
                        options={[
                            { label: t('options.closeAction.ask'), value: 'ask' },
                            { label: t('options.closeAction.minimize'), value: 'minimize' },
                            { label: t('options.closeAction.quit'), value: 'quit' },
                        ]}
                    />
                </div>

                {onTabWindowCloseActionChange && (
                    <div className={a.settingRow}>
                        <div className={a.labelInfo}>
                            <div className={a.rowTitle}>
                                {t('appearance.tabWindowCloseActionTitle', '关闭独立子窗口时')}
                            </div>
                            <div className={a.rowSub}>
                                {t(
                                    'appearance.tabWindowCloseActionDesc',
                                    '设置关闭由 Tab 拆出的独立子窗口时，还原回主窗口标签页还是直接关闭并断开连接'
                                )}
                            </div>
                        </div>
                        <Select
                            value={tabWindowCloseAction}
                            onValueChange={onTabWindowCloseActionChange}
                            className={a.controlSelect}
                            style={{ width: 220 }}
                            options={[
                                {
                                    label: t('options.tabWindowCloseAction.restore', '还原回主窗口标签页'),
                                    value: 'restore',
                                },
                                {
                                    label: t('options.tabWindowCloseAction.close', '关闭窗口并断开连接'),
                                    value: 'close',
                                },
                            ]}
                        />
                    </div>
                )}
            </div>
        </div>
    )
}
