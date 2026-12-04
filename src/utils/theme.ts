import { AppSettings } from '@/types'
import { appStorage, StorageKey } from '@/utils/storage'

export const DEFAULT_SETTINGS: AppSettings = {
    themeMode: 'light',
    fontFamily: 'Consolas',
    fontSize: '13',
    autoConnect: false,
    dbDefaultLimit: '50',
    globalFontFamily: 'system',
    closeAction: 'ask',
    tabWindowCloseAction: 'restore',
    language: 'system',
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

export function applyThemeMode(mode: 'light' | 'dark' | 'system') {
    let resolved: 'light' | 'dark' = 'light'
    if (mode === 'system') {
        const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        resolved = isDark ? 'dark' : 'light'
    } else if (mode === 'dark') {
        resolved = 'dark'
    }
    document.documentElement.setAttribute('data-theme', resolved)
}

export function getCachedSettings(): AppSettings {
    const cached = appStorage.get<AppSettings>(StorageKey.AppSettings, DEFAULT_SETTINGS)
    return { ...DEFAULT_SETTINGS, ...cached }
}

export function setCachedSettings(settings: AppSettings) {
    appStorage.set(StorageKey.AppSettings, settings)
}
