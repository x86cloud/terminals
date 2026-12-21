import { invoke } from '@tauri-apps/api/core'
import { applyGlobalFont, applyThemeMode, getCachedSettings } from '@/utils/theme'
import zh from '@/locales/zh-CN/titlebar.json'
import en from '@/locales/en-US/titlebar.json'
import '@/styles/global.css'
import './menu.less'

const show = document.querySelector<HTMLButtonElement>('#show')!
const quit = document.querySelector<HTMLButtonElement>('#quit')!

function syncAppearance() {
    const settings = getCachedSettings()
    applyThemeMode(settings.themeMode, settings.accentColor)
    applyGlobalFont(settings.globalFontFamily)
    const language = settings.language === 'system' ? navigator.language : settings.language
    const chinese = language?.toLowerCase().startsWith('zh')
    const labels = chinese ? zh : en
    document.documentElement.lang = chinese ? 'zh-CN' : 'en-US'
    show.querySelector('span')!.textContent = labels.trayShow
    quit.querySelector('span')!.textContent = labels.trayQuit
}

function send(action: 'ready' | 'dismiss' | 'show' | 'quit') {
    return invoke('tray_menu_action', { action }).catch(console.error)
}

syncAppearance()
window.addEventListener('storage', syncAppearance)
window.addEventListener('focus', syncAppearance)
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncAppearance)

show.addEventListener('click', () => send('show'))
quit.addEventListener('click', () => send('quit'))
document.addEventListener('contextmenu', event => event.preventDefault())
document.addEventListener('pointerdown', event => {
    if (event.target === document.body) void send('dismiss')
})
window.addEventListener('blur', () => {
    // Never reopen with the destructive action focused.
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur()
})
document.addEventListener('keydown', event => {
    const current = document.activeElement
    switch (event.key) {
        case 'Escape':
            void send('dismiss')
            break
        case 'Home':
            show.focus()
            break
        case 'End':
            quit.focus()
            break
        case 'ArrowUp':
        case 'ArrowDown':
        case 'Tab': {
            const backwards = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey)
            const first = current === quit || (current !== show && !backwards)
            const target = first ? show : quit
            target.focus()
            break
        }
        case 'Enter':
            if (current !== show && current !== quit) void send('show')
            else return
            break
        default:
            return
    }
    event.preventDefault()
})

void send('ready')
