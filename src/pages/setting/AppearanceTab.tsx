import { Card, Select, Stack } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import a from './AppearanceTab.module.less'

interface AppearanceTabProps {
    themeMode: 'light' | 'dark' | 'system'
    globalFontFamily: string
    closeAction?: 'ask' | 'minimize' | 'quit'
    tabWindowCloseAction?: 'restore' | 'close'
    language?: 'system' | 'zh-CN' | 'en-US'
    onThemeChange: (mode: 'light' | 'dark' | 'system') => void
    onGlobalFontChange: (fontKey: string) => void
    onCloseActionChange: (action: 'ask' | 'minimize' | 'quit') => void
    onTabWindowCloseActionChange?: (action: 'restore' | 'close') => void
    onLanguageChange?: (lang: 'system' | 'zh-CN' | 'en-US') => void
}

export default function AppearanceTab({
    themeMode,
    globalFontFamily,
    closeAction = 'ask',
    tabWindowCloseAction = 'restore',
    language = 'system',
    onThemeChange,
    onGlobalFontChange,
    onCloseActionChange,
    onTabWindowCloseActionChange,
    onLanguageChange,
}: AppearanceTabProps) {
    const { t } = useTranslation('settings')

    return (
        <Stack gap={16} style={{ width: '100%' }}>
            <div>
                <div className={a.sectionTitle}>{t('appearance.sectionTitle')}</div>
                <div className={a.sectionDesc}>{t('appearance.sectionDesc')}</div>
            </div>

            <Card style={{ borderRadius: 8 }}>
                <Stack gap={20} style={{ width: '100%' }}>
                    {onLanguageChange && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <div style={{ fontWeight: 600, fontSize: 14 }}>{t('appearance.languageTitle')}</div>
                                <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                    {t('appearance.languageDesc')}
                                </div>
                            </div>
                            <Select
                                value={language}
                                onValueChange={onLanguageChange}
                                style={{ width: 220 }}
                                options={[
                                    { label: t('options.lang.system'), value: 'system' },
                                    { label: t('options.lang.zhCN'), value: 'zh-CN' },
                                    { label: t('options.lang.enUS'), value: 'en-US' },
                                ]}
                            />
                        </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{t('appearance.themeTitle')}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                {t('appearance.themeDesc')}
                            </div>
                        </div>
                        <Select
                            value={themeMode}
                            onValueChange={onThemeChange}
                            style={{ width: 220 }}
                            options={[
                                { label: t('options.theme.light'), value: 'light' },
                                { label: t('options.theme.dark'), value: 'dark' },
                                { label: t('options.theme.system'), value: 'system' },
                            ]}
                        />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{t('appearance.fontTitle')}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                {t('appearance.fontDesc')}
                            </div>
                        </div>
                        <Select
                            value={globalFontFamily}
                            onValueChange={onGlobalFontChange}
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
                </Stack>
            </Card>

            <div>
                <div className={a.sectionTitle}>{t('appearance.windowSectionTitle')}</div>
                <div className={a.sectionDesc}>{t('appearance.windowSectionDesc')}</div>
            </div>

            <Card style={{ borderRadius: 8 }}>
                <Stack gap={20} style={{ width: '100%' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{t('appearance.closeActionTitle')}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                {t('appearance.closeActionDesc')}
                            </div>
                        </div>
                        <Select
                            value={closeAction}
                            onValueChange={onCloseActionChange}
                            style={{ width: 220 }}
                            options={[
                                { label: t('options.closeAction.ask'), value: 'ask' },
                                { label: t('options.closeAction.minimize'), value: 'minimize' },
                                { label: t('options.closeAction.quit'), value: 'quit' },
                            ]}
                        />
                    </div>

                    {onTabWindowCloseActionChange && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div>
                                <div style={{ fontWeight: 600, fontSize: 14 }}>
                                    {t('appearance.tabWindowCloseActionTitle', '关闭独立子窗口时')}
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                    {t(
                                        'appearance.tabWindowCloseActionDesc',
                                        '设置关闭由 Tab 拆出的独立子窗口时，还原回主窗口标签页还是直接关闭并断开连接'
                                    )}
                                </div>
                            </div>
                            <Select
                                value={tabWindowCloseAction}
                                onValueChange={onTabWindowCloseActionChange}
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
                </Stack>
            </Card>
        </Stack>
    )
}
