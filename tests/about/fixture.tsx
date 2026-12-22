import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import '../../src/styles/global.css'
import i18n from '../../src/i18n'
import { DEFAULT_SETTINGS } from '../../src/utils/theme'
import type { AppSettings } from '../../src/types'

const params = new URLSearchParams(location.search)
const calls: unknown[] = []
mockWindows('main')
mockIPC(async (cmd, args) => {
    calls.push({ cmd, args })
    if (cmd === 'get_app_version') {
        if (params.has('missing')) throw new Error('missing')
        return {version:'v1.1.1', gitCommit:'b15aecef', platform:'windows/x86_64', runtime:'Rust / Tauri 2.13.0', buildDate:'2026-12-20'}
    }
    if (cmd === 'check_for_updates') {
        return new Promise((resolve, reject) => {
            Object.assign(window, {
                complete: (value: string) => value === 'rateLimit' ? reject(value) : resolve({
                    currentVersion:'v1.1.1', latestVersion:value, hasUpdate:value !== 'v1.1.1',
                    checkedAt:'2026-12-21T08:10:00Z', publishedAt:'2026-12-20T08:10:00Z',
                    releaseNotes:params.has('noNotes') ? '' : '改进了 SSH 连接的稳定性。\n支持按名称筛选容器。\n<em>Plain text</em>',
                    releaseUrl:'https://github.com/x86cloud/terminals/releases/tag/' + value,
                }),
            })
        })
    }
}, {shouldMockEvents:true})

async function main() {
    const {default: SettingsModal} = await import('../../src/pages/setting/SettingsModal')
    const {useStartupUpdateCheck,checkUpdates} = await import('../../src/utils/updater')
    const {ToastContainer} = await import('../../src/components/ui')
    await i18n.changeLanguage(params.get('lang') || 'zh-CN')
    document.documentElement.dataset.theme = params.get('theme') || 'light'
    Object.assign(window, {calls,checkUpdates})
    function Fixture() {
        const [settings, save] = useState<AppSettings>({...DEFAULT_SETTINGS, checkUpdatesOnStartup:params.has('auto')})
        useStartupUpdateCheck(settings.checkUpdatesOnStartup !== false, 60)
        return <><SettingsModal open settings={settings} onSave={save} onClose={() => {}} /><ToastContainer /></>
    }
    createRoot(document.getElementById('root')!).render(<Fixture />)
}
void main()
