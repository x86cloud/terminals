import { AppSettings } from '@/types'
import { appStorage, StorageKey } from '@/utils/storage'

export type AccentPresetKey = 'blue' | 'indigo' | 'violet' | 'teal' | 'emerald' | 'amber'

export interface AccentPreset {
    key: AccentPresetKey
    light: string
    lightDim: string
    dark: string
    darkDim: string
}

export const ACCENT_PRESETS: AccentPreset[] = [
    { key: 'blue', light: '#3370ff', lightDim: '#2458d6', dark: '#4c88ff', darkDim: '#3773f5' },
    { key: 'indigo', light: '#5e6ad2', lightDim: '#4c57bd', dark: '#7480ee', darkDim: '#5d69d8' },
    { key: 'violet', light: '#7c3aed', lightDim: '#6528d4', dark: '#9867f9', darkDim: '#804ee6' },
    { key: 'teal', light: '#0d9488', lightDim: '#0b7a70', dark: '#2dd4bf', darkDim: '#14b8a6' },
    { key: 'emerald', light: '#10b981', lightDim: '#099668', dark: '#34d399', darkDim: '#10b981' },
    { key: 'amber', light: '#d97706', lightDim: '#b45309', dark: '#f59e0b', darkDim: '#d97706' },
]

export const DEFAULT_SETTINGS: AppSettings = {
    themeMode: 'light',
    fontFamily: 'Consolas',
    fontSize: '13',
    autoConnect: false,
    dbDefaultLimit: '50',
    globalFontFamily: 'system',
    closeAction: 'ask',
    tabWindowCloseAction: 'restore',
    checkUpdatesOnStartup: true,
    language: 'system',
    accentColor: 'blue',
}

const GLOBAL_FONT_MAP: Record<string, string> = {
    system: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI", sans-serif',
    msyh: '"Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    segoe: '"Segoe UI", "Microsoft YaHei UI", sans-serif',
    inter: '"Inter", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif',
    harmony: '"HarmonyOS Sans SC", "HarmonyOS Sans", "PingFang SC", "Microsoft YaHei UI", sans-serif',
    mono: 'ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, Consolas, "Courier New", monospace',
}

export function resolveGlobalFontFamily(fontKey?: string): string {
    const key = fontKey || 'system'
    return GLOBAL_FONT_MAP[key] || GLOBAL_FONT_MAP.system
}

export function applyGlobalFont(fontKey?: string) {
    const fontStr = resolveGlobalFontFamily(fontKey)
    document.documentElement.style.setProperty('--font-family', fontStr)
    if (document.body) {
        document.body.style.fontFamily = fontStr
    }
}

export function applyAccentColor(accentKey?: string, resolvedTheme?: 'light' | 'dark') {
    const key = (accentKey || 'blue') as AccentPresetKey
    const preset = ACCENT_PRESETS.find((p) => p.key === key) || ACCENT_PRESETS[0]
    const theme =
        resolvedTheme ||
        (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light')
    const isDark = theme === 'dark'
    const primary = isDark ? preset.dark : preset.light
    const dim = isDark ? preset.darkDim : preset.lightDim

    const root = document.documentElement
    root.setAttribute('data-accent', preset.key)
    root.style.setProperty('--accent', primary)
    root.style.setProperty('--accent-dim', dim)
    root.style.setProperty(
        '--accent-soft',
        `color-mix(in srgb, ${primary} ${isDark ? '15%' : '10%'}, transparent)`
    )
    root.style.setProperty(
        '--accent-dim-2',
        `color-mix(in srgb, ${primary} ${isDark ? '20%' : '13%'}, transparent)`
    )
}

export function applyThemeMode(mode: 'light' | 'dark' | 'system', accentKey?: string) {
    let resolved: 'light' | 'dark' = 'light'
    if (mode === 'system') {
        const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        resolved = isDark ? 'dark' : 'light'
    } else if (mode === 'dark') {
        resolved = 'dark'
    }
    document.documentElement.setAttribute('data-theme', resolved)
    if (accentKey !== undefined) {
        applyAccentColor(accentKey, resolved)
    } else {
        const currentAccent = document.documentElement.getAttribute('data-accent') || undefined
        if (currentAccent) {
            applyAccentColor(currentAccent, resolved)
        }
    }
}

export function getCachedSettings(): AppSettings {
    const cached = appStorage.get<AppSettings>(StorageKey.AppSettings, DEFAULT_SETTINGS)
    return { ...DEFAULT_SETTINGS, ...cached }
}

export function setCachedSettings(settings: AppSettings) {
    appStorage.set(StorageKey.AppSettings, settings)
}
