import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type {
    AppSettings,
    AppVersionInfo,
    ConfigIOResult,
    ServerConfig,
    ServerGroup,
    UpdateCheckResult,
} from '../types'
import { emitGlobalEvent } from './events'

export interface ActiveConnectionInfo {
    protocol: string
    id: string
    name: string
    host?: string
    port?: number
    database?: string
    namespace?: string
    path?: string
}

export const systemApi = {
    // 版本信息与更新
    getAppVersion: (): Promise<AppVersionInfo> =>
        invoke<AppVersionInfo>('get_app_version').catch(() => ({
            version: 'v1.0.6',
            gitCommit: 'dev',
            buildDate: '',
            goVersion: '',
            platform: 'windows/amd64',
        })),
    checkForUpdates: (): Promise<UpdateCheckResult> =>
        invoke<UpdateCheckResult>('check_for_updates'),
    openBrowser: async (targetUrl: string): Promise<void> => {
        try {
            await invoke('open_browser', { targetUrl })
        } catch {
            window.open(targetUrl, '_blank')
        }
    },

    // 窗口与系统操作
    hideWindow: async (): Promise<void> => {
        try {
            await invoke('hide_window')
            return
        } catch {}
        try {
            await getCurrentWindow().hide()
        } catch (e) {
            console.warn('hideWindow failed:', e)
        }
    },
    quitApp: async (): Promise<void> => {
        try {
            await invoke('quit_app')
            return
        } catch {}
        try {
            await getCurrentWindow().close()
        } catch (e) {
            console.warn('quitApp failed:', e)
        }
    },
    openTabWindow: async (params: {
        windowLabel: string
        title: string
        urlQuery: string
        x?: number
        y?: number
        width?: number
        height?: number
    }): Promise<void> => {
        await invoke('open_tab_window', params)
    },
    focusWindow: async (windowLabel: string): Promise<boolean> => {
        try {
            return await invoke<boolean>('focus_window', { windowLabel })
        } catch {
            return false
        }
    },
    closeTabWindow: async (windowLabel: string): Promise<void> => {
        try {
            await invoke('close_tab_window', { windowLabel })
            return
        } catch {}
        try {
            await getCurrentWindow().destroy()
        } catch {}
    },
    emitGlobalEvent,

    // 设置持久化
    getAppSettings: (): Promise<AppSettings> => invoke<AppSettings>('get_app_settings'),
    saveAppSettings: (settings: AppSettings): Promise<AppSettings> =>
        invoke<AppSettings>('save_app_settings', { settings }),

    // 服务器配置
    listServers: (): Promise<ServerConfig[]> =>
        invoke<ServerConfig[]>('list_servers').then((r) => r || []),
    saveServer: (cfg: ServerConfig): Promise<ServerConfig> =>
        invoke<ServerConfig>('save_server', { cfg }),
    deleteServer: (id: string): Promise<void> => invoke<void>('delete_server', { id }),
    selectPrivateKey: (): Promise<string> => invoke<string>('select_private_key'),
    selectCertFile: (): Promise<string> => invoke<string>('select_cert_file'),

    // 分组管理
    listGroups: (): Promise<ServerGroup[]> =>
        invoke<ServerGroup[]>('list_groups').then((r) => r || []),
    saveGroup: (g: ServerGroup): Promise<ServerGroup> =>
        invoke<ServerGroup>('save_group', { g }),
    deleteGroup: (id: string): Promise<void> => invoke<void>('delete_group', { id }),
    moveServerToGroup: (serverId: string, groupId: string): Promise<void> =>
        invoke<void>('move_server_to_group', { serverId, groupId }),

    // 配置导入/导出
    exportServersConfig: (): Promise<ConfigIOResult> =>
        invoke<ConfigIOResult>('export_servers_config'),
    importServersConfig: (): Promise<ConfigIOResult> =>
        invoke<ConfigIOResult>('import_servers_config'),
}
