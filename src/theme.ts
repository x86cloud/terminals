import { theme, type ThemeConfig } from 'antd'
import type { ITheme } from '@xterm/xterm'
import { resolveGlobalFontFamily } from '@/utils/theme'

export function getAntdTheme(
    themeMode: 'dark' | 'light' | 'system' = 'dark',
    globalFontFamily?: string
): ThemeConfig {
    const prefersDark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    const isDark = themeMode === 'dark' || (themeMode === 'system' && prefersDark)

    return {
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
            colorPrimary: '#3b82f6',
            colorInfo: '#3b82f6',
            colorSuccess: '#10b981',
            colorWarning: '#f59e0b',
            colorError: '#ef4444',
            borderRadius: 10,
            borderRadiusSM: 6,
            borderRadiusLG: 16,
            borderRadiusXS: 4,
            fontFamily: resolveGlobalFontFamily(globalFontFamily),
            colorBgBase: isDark ? '#0a0b0e' : '#ffffff',
            colorBgContainer: isDark ? '#1b1e23' : '#ffffff',
            colorBgElevated: isDark ? '#22262d' : '#ffffff',
            colorBorder: isDark ? '#2d333b' : '#e2e8f0',
            colorBorderSecondary: isDark ? '#22262d' : '#f1f3f5',
            colorText: isDark ? '#e5e7eb' : '#1f2733',
            colorTextSecondary: isDark ? '#9ca3af' : '#667085',
            colorTextTertiary: isDark ? '#6b7280' : '#98a2b3',
            colorTextQuaternary: isDark ? '#4b5563' : '#d0d5dd',
        },
        components: {
            Button: {
                controlHeight: 32,
                borderRadius: 10,
                borderRadiusSM: 6,
                borderRadiusLG: 12,
            },
            Input: {
                controlHeight: 32,
                borderRadius: 10,
                borderRadiusSM: 6,
                borderRadiusLG: 12,
                colorBgContainer: isDark ? '#181a1f' : '#ffffff',
            },
            InputNumber: {
                controlHeight: 32,
                borderRadius: 10,
                borderRadiusSM: 6,
                borderRadiusLG: 12,
                colorBgContainer: isDark ? '#181a1f' : '#ffffff',
            },
            Select: {
                controlHeight: 32,
                borderRadius: 10,
                borderRadiusSM: 6,
                colorBgContainer: isDark ? '#181a1f' : '#ffffff',
                colorBgElevated: isDark ? '#22262d' : '#ffffff',
            },
            Modal: {
                borderRadiusLG: 18,
                colorBgElevated: isDark ? '#1e2228' : '#ffffff',
                headerBg: isDark ? '#1e2228' : '#ffffff',
            },
            Table: {
                borderRadius: 0,
                borderRadiusLG: 0,
                borderRadiusSM: 0,
                borderRadiusXS: 0,
                headerBorderRadius: 0,
                colorBgContainer: isDark ? '#181a1f' : '#ffffff',
                headerBg: isDark ? '#20242b' : '#e9edf2',
            },
            Tabs: {
                cardHeight: 34,
                borderRadius: 10,
            },
            Tree: {
                colorBgContainer: 'transparent',
                borderRadius: 6,
            },
            Drawer: {
                colorBgElevated: isDark ? '#181a1f' : '#ffffff',
            },
            Card: {
                borderRadiusLG: 14,
                colorBgContainer: isDark ? '#1e2228' : '#ffffff',
                colorBorderSecondary: isDark ? '#2d333b' : '#eaecf0',
            },
            Collapse: {
                borderRadiusLG: 12,
                colorBgContainer: isDark ? '#1b1e23' : '#eaedf3',
                colorBorder: isDark ? '#2d333b' : '#e2e8f0',
            },
            Dropdown: {
                borderRadiusLG: 10,
                colorBgElevated: isDark ? '#22262d' : '#ffffff',
            },
            Menu: {
                borderRadius: 8,
                colorBgContainer: isDark ? '#22262d' : '#ffffff',
                colorBgElevated: isDark ? '#22262d' : '#ffffff',
            },
            Segmented: {
                borderRadius: 10,
                borderRadiusSM: 8,
                trackBg: isDark ? '#141619' : '#e2e6ec',
                itemSelectedBg: isDark ? '#2d333b' : '#ffffff',
            },
            Radio: {
                borderRadius: 10,
                buttonBg: isDark ? '#1b1e23' : '#ffffff',
                buttonCheckedBg: isDark ? '#1b1e23' : '#ffffff',
                buttonSolidCheckedBg: isDark ? '#255cd8' : '#3370ff',
                buttonSolidCheckedColor: '#ffffff',
                buttonSolidCheckedHoverBg: isDark ? '#1d4ed8' : '#2563eb',
                buttonSolidCheckedActiveBg: isDark ? '#1e40af' : '#1d4ed8',
            },
            Tooltip: {
                borderRadius: 8,
                colorBgSpotlight: isDark ? '#2d333b' : '#333333',
            },
        },
    }
}

export const LIGHT_TERM_THEME: ITheme = {
    background: '#ffffff',
    foreground: '#1f2733',
    cursor: '#255cd8',
    selectionBackground: '#dbeafe',
    black: '#1f2733',
    red: '#d6453f',
    green: '#1c8830',
    yellow: '#9a6700',
    blue: '#0969da',
    magenta: '#8250df',
    cyan: '#1c8fc4',
    white: '#6b7686',
    brightBlack: '#6b7686',
    brightRed: '#e5534b',
    brightGreen: '#2a8536',
    brightYellow: '#bf8700',
    brightBlue: '#218bff',
    brightMagenta: '#a371f7',
    brightCyan: '#39c5de',
    brightWhite: '#1f2733',
}

export const DARK_TERM_THEME: ITheme = {
    background: '#0a0b0e',
    foreground: '#e1e4ea',
    cursor: '#29b6f6',
    selectionBackground: '#304d6d',
    black: '#0a0b0e',
    red: '#ef5350',
    green: '#66bb6a',
    yellow: '#ffa726',
    blue: '#42a5f5',
    magenta: '#ab47bc',
    cyan: '#26c6da',
    white: '#e1e4ea',
    brightBlack: '#606673',
    brightRed: '#ff7371',
    brightGreen: '#81c784',
    brightYellow: '#ffb74d',
    brightBlue: '#64b5f6',
    brightMagenta: '#ba68c8',
    brightCyan: '#4dd0e1',
    brightWhite: '#ffffff',
}

export function getTerminalTheme(isDark: boolean): ITheme {
    return isDark ? DARK_TERM_THEME : LIGHT_TERM_THEME
}

