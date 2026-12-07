import { useEffect } from 'react'
import { toast } from '@/components/ui'
import i18n from '@/i18n'
import { API } from '@/api'

/**
 * 静默检查新版本并在发现新版本时弹出消息提醒
 */
export async function checkUpdateSilently(): Promise<void> {
    try {
        const res = await API.checkForUpdates()
        if (res && res.hasUpdate && res.latestVersion) {
            toast.info(
                <span
                    style={{ cursor: 'pointer', textDecoration: 'underline' }}
                    onClick={() => {
                        const url = res.releaseUrl || res.repoUrl || 'https://github.com/x86cloud/terminals/releases'
                        void API.openBrowser(url)
                    }}
                >
                    {i18n.t('settings:about.newVersionFound', '发现新版本 {{version}}，点击更新', {
                        version: res.latestVersion,
                    })}
                </span>,
                8000,
            )
        }
    } catch {
        // 静默失败，不打扰用户正常启动使用
    }
}

/**
 * 软件启动后静默检查新版本的 Hook
 * @param delayMs 延迟毫秒数，默认 2500ms，避免与冷启动首屏加载争抢资源
 */
export function useStartupUpdateCheck(delayMs: number = 2500) {
    useEffect(() => {
        const timer = setTimeout(() => {
            void checkUpdateSilently()
        }, delayMs)

        return () => clearTimeout(timer)
    }, [delayMs])
}
