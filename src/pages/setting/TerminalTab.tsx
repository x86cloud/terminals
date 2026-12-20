import { Check, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button, Card, InputNumber, Select, Slider, Stack, Inline } from '@/components/ui'
import { useTheme } from '@/contexts/ThemeContext'
import { getTerminalTheme, TERMINAL_THEME_PRESETS } from '@/theme'
import s from './TerminalTab.module.less'

interface TerminalTabProps {
    terminalTheme: string
    fontSize: number
    fontFamily: string
    onTerminalThemeChange: (themeId: string) => void
    onFontSizeChange: (size: number) => void
    onFontFamilyChange: (fontFamily: string) => void
}

const FONT_OPTIONS = [
    { label: 'Consolas (Default)', value: 'Consolas' },
    { label: 'Cascadia Mono', value: '"Cascadia Mono"' },
    { label: 'JetBrains Mono', value: '"JetBrains Mono"' },
    { label: 'Fira Code', value: '"Fira Code"' },
    { label: 'SF Mono / Menlo', value: 'Menlo' },
    { label: 'Courier New', value: '"Courier New"' },
]

export default function TerminalTab({
    terminalTheme,
    fontSize,
    fontFamily,
    onTerminalThemeChange,
    onFontSizeChange,
    onFontFamilyChange,
}: TerminalTabProps) {
    const { t } = useTranslation('settings')
    const { isDark } = useTheme()

    const resolvedTheme = getTerminalTheme(isDark, terminalTheme)
    const previewFont = fontFamily
        ? `${fontFamily}, Consolas, "Courier New", monospace`
        : 'Consolas, "Courier New", monospace'

    const safeSize = Number.isFinite(fontSize) && fontSize >= 10 && fontSize <= 24 ? fontSize : 14

    return (
        <Stack gap={16} style={{ width: '100%' }}>
            <div>
                <div className={s.sectionTitle}>{t('terminal.sectionTitle', '终端外观与字体')}</div>
                <div className={s.sectionDesc}>
                    {t('terminal.sectionDesc', '自定义 SSH 与容器终端的配色方案、字体与字号（修改后实时生效）。')}
                </div>
            </div>

            {/* 实时预览 */}
            <Card title={t('terminal.previewTitle', '实时预览')} style={{ borderRadius: 8 }}>
                <div
                    className={s.previewBox}
                    style={{
                        background: resolvedTheme.background,
                        color: resolvedTheme.foreground,
                        fontFamily: previewFont,
                        fontSize: `${safeSize}px`,
                    }}
                >
                    <div className={s.previewLine}>
                        <span style={{ color: resolvedTheme.green }}>root@prod-01</span>
                        <span>:</span>
                        <span style={{ color: resolvedTheme.blue }}>~/app</span>
                        <span>$ docker ps --format &quot;table &#123;&#123;.Names&#125;&#125;&quot;</span>
                    </div>
                    <div className={s.previewLine}>
                        <span style={{ color: resolvedTheme.cyan }}>[INFO]</span>{' '}
                        <span>api-gateway</span>{' '}
                        <span style={{ color: resolvedTheme.yellow }}>Up 14 days</span>{' '}
                        <span style={{ color: resolvedTheme.magenta }}>0.0.0.0:8080-&gt;8080/tcp</span>
                    </div>
                    <div className={s.previewLine}>
                        <span style={{ color: resolvedTheme.red }}>[WARN]</span>{' '}
                        <span>latency=18ms</span>{' '}
                        <span
                            style={{
                                display: 'inline-block',
                                width: 7,
                                height: '1.1em',
                                verticalAlign: 'text-bottom',
                                background: resolvedTheme.cursor,
                            }}
                        />
                    </div>
                </div>
            </Card>

            {/* 字体与字号 */}
            <Card title={t('terminal.fontSectionTitle', '字体与字号')} style={{ borderRadius: 8 }}>
                <Stack gap={18}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>
                                {t('terminal.fontSizeTitle', '终端字体大小 (px)')}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                {t('terminal.fontSizeDesc', '控制终端字符显示大小（支持 10 ~ 24 px）')}
                            </div>
                        </div>
                        <Inline gap={10} style={{ width: 280 }}>
                            <Slider
                                min={10}
                                max={24}
                                step={1}
                                value={safeSize}
                                onValueChange={onFontSizeChange}
                                style={{ flex: 1 }}
                            />
                            <InputNumber
                                size="sm"
                                min={10}
                                max={24}
                                value={safeSize}
                                onValueChange={(v) => {
                                    if (v !== null) onFontSizeChange(v)
                                }}
                                style={{ width: 64 }}
                            />
                            <Button
                                size="sm"
                                variant="ghost"
                                icon={<RotateCcw size={13} />}
                                onClick={() => onFontSizeChange(14)}
                                title="14px"
                            />
                        </Inline>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>
                                {t('terminal.fontFamilyTitle', '终端等宽字体')}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>
                                {t('terminal.fontFamilyDesc', '选择适合终端代码阅读的等宽字体家族')}
                            </div>
                        </div>
                        <Select
                            value={fontFamily || 'Consolas'}
                            onValueChange={onFontFamilyChange}
                            style={{ width: 220 }}
                            options={FONT_OPTIONS}
                        />
                    </div>
                </Stack>
            </Card>

            {/* 配色方案网格 */}
            <Card title={t('terminal.themeSectionTitle', '终端配色方案')} style={{ borderRadius: 8 }}>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 12 }}>
                    {t('terminal.themeSectionDesc', '选择跟随应用主题或指定固定终端 ANSI 配色方案。')}
                </div>
                <div className={s.schemeGrid}>
                    {/* 跟随应用主题 */}
                    <button
                        type="button"
                        className={`${s.schemeCard} ${!terminalTheme || terminalTheme === 'auto' ? s.active : ''}`}
                        onClick={() => onTerminalThemeChange('auto')}
                    >
                        <div
                            className={s.schemeSwatch}
                            style={{
                                background: isDark ? '#101217' : '#ffffff',
                                color: isDark ? '#e5e8ef' : '#18202c',
                            }}
                        >
                            <span>$_</span>
                            <span className={s.paletteDots}>
                                <span className={s.dot} style={{ background: '#3b82f6' }} />
                                <span className={s.dot} style={{ background: '#10b981' }} />
                                <span className={s.dot} style={{ background: '#f59e0b' }} />
                                <span className={s.dot} style={{ background: '#ef4444' }} />
                            </span>
                        </div>
                        <div className={s.schemeMeta}>
                            <div>
                                <div className={s.schemeName}>{t('terminal.autoThemeName', '跟随应用主题')}</div>
                                <div className={s.schemeSub}>{t('terminal.autoThemeDesc', '随浅/深色自动切换')}</div>
                            </div>
                            {(!terminalTheme || terminalTheme === 'auto') && (
                                <Check size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                            )}
                        </div>
                    </button>

                    {TERMINAL_THEME_PRESETS.map((preset) => {
                        const isActive = terminalTheme === preset.id
                        const th = preset.theme
                        return (
                            <button
                                key={preset.id}
                                type="button"
                                className={`${s.schemeCard} ${isActive ? s.active : ''}`}
                                onClick={() => onTerminalThemeChange(preset.id)}
                            >
                                <div
                                    className={s.schemeSwatch}
                                    style={{
                                        background: th.background,
                                        color: th.foreground,
                                    }}
                                >
                                    <span>$_</span>
                                    <span className={s.paletteDots}>
                                        <span className={s.dot} style={{ background: th.red }} />
                                        <span className={s.dot} style={{ background: th.green }} />
                                        <span className={s.dot} style={{ background: th.yellow }} />
                                        <span className={s.dot} style={{ background: th.blue }} />
                                        <span className={s.dot} style={{ background: th.magenta }} />
                                        <span className={s.dot} style={{ background: th.cyan }} />
                                    </span>
                                </div>
                                <div className={s.schemeMeta}>
                                    <div>
                                        <div className={s.schemeName}>{preset.name}</div>
                                        <div className={s.schemeSub}>{preset.isDark ? 'Dark' : 'Light'}</div>
                                    </div>
                                    {isActive && (
                                        <Check size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                                    )}
                                </div>
                            </button>
                        )
                    })}
                </div>
            </Card>
        </Stack>
    )
}
