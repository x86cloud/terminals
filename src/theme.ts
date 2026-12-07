import type { ITheme } from '@xterm/xterm'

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
