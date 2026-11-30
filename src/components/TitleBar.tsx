import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Tooltip, Dropdown } from 'antd'
import type { MenuProps } from 'antd'
import {
    Pin,
    Settings,
    Minus,
    Square,
    Copy,
    X,
    Sun,
    Moon,
    PanelLeft,
    Languages,
    CornerDownLeft,
} from 'lucide-react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useTranslation } from 'react-i18next'
import { useSession } from '@/contexts/SessionContext'
import AppLogo from './AppLogo'
import s from './TitleBar.module.less'

interface TitleBarProps {
    onOpenSettings?: () => void
    activeTitle?: string
    titleIcon?: React.ReactNode
    isDetachedWindow?: boolean
    onRestoreToMain?: () => void
    themeMode?: 'light' | 'dark' | 'system'
    onToggleTheme?: () => void
    sidebarOpen?: boolean
    onToggleSidebar?: () => void
    onRequestClose?: () => void
    language?: 'system' | 'zh-CN' | 'en-US'
    onChangeLanguage?: (lang: 'system' | 'zh-CN' | 'en-US') => void
}

export const TitleBar: React.FC<TitleBarProps> = ({
    onOpenSettings,
    activeTitle,
    titleIcon,
    isDetachedWindow = false,
    onRestoreToMain,
    themeMode = 'dark',
    onToggleTheme,
    sidebarOpen,
    onToggleSidebar,
    onRequestClose,
    language = 'system',
    onChangeLanguage,
}) => {
    const { t } = useTranslation('titlebar')
    const session = useSession()
    const isSidebarOpen = sidebarOpen ?? session.sidebarOpen
    const handleToggleSidebar = onToggleSidebar ?? session.toggleSidebar
    const [isMaximised, setIsMaximised] = useState<boolean>(false)
    const [isAlwaysOnTop, setIsAlwaysOnTop] = useState<boolean>(false)
    const [langDropdownOpen, setLangDropdownOpen] = useState<boolean>(false)
    const resizeRafRef = useRef<number>(0)

    const updateWindowStates = useCallback(async () => {
        try {
            const appWin = getCurrentWindow()
            const max = await appWin.isMaximized()
            setIsMaximised(!!max)
        } catch {
            // fallback
        }
    }, [])

    useEffect(() => {
        let active = true
        let unlistenResize: (() => void) | null = null
        void updateWindowStates()

        const scheduleUpdate = () => {
            if (!active || resizeRafRef.current) return
            resizeRafRef.current = requestAnimationFrame(() => {
                resizeRafRef.current = 0
                if (active) void updateWindowStates()
            })
        }

        try {
            getCurrentWindow()
                .onResized(scheduleUpdate)
                .then((unlisten) => {
                    if (active) unlistenResize = unlisten
                    else unlisten()
                })
                .catch(() => {})
        } catch {
            // fallback
        }

        return () => {
            active = false
            if (resizeRafRef.current) {
                cancelAnimationFrame(resizeRafRef.current)
                resizeRafRef.current = 0
            }
            if (unlistenResize) unlistenResize()
        }
    }, [updateWindowStates])

    const handleMinimise = () => {
        try {
            void getCurrentWindow().minimize()
        } catch (e) {
            console.warn('minimize not supported:', e)
        }
    }

    const handleToggleMaximise = async () => {
        try {
            await getCurrentWindow().toggleMaximize()
            void updateWindowStates()
        } catch (e) {
            console.warn('toggleMaximize not supported:', e)
        }
    }

    const handleClose = () => {
        if (onRequestClose) {
            onRequestClose()
            return
        }
        try {
            void getCurrentWindow().close()
        } catch (e) {
            console.warn('close not supported:', e)
        }
    }

    const handleToggleAlwaysOnTop = () => {
        const nextState = !isAlwaysOnTop
        setIsAlwaysOnTop(nextState)
        try {
            void getCurrentWindow().setAlwaysOnTop(nextState)
        } catch (e) {
            console.warn('setAlwaysOnTop not supported:', e)
        }
    }

    const isCurrentDark =
        themeMode === 'dark' ||
        (themeMode === 'system' &&
            typeof window !== 'undefined' &&
            window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches)

    const langMenuItems: MenuProps['items'] = [
        {
            key: 'system',
            label: t('titlebar:langSystem', '跟随系统'),
            onClick: () => {
                setLangDropdownOpen(false)
                onChangeLanguage?.('system')
            },
        },
        {
            key: 'zh-CN',
            label: t('titlebar:langZh', '简体中文'),
            onClick: () => {
                setLangDropdownOpen(false)
                onChangeLanguage?.('zh-CN')
            },
        },
        {
            key: 'en-US',
            label: t('titlebar:langEn', 'English'),
            onClick: () => {
                setLangDropdownOpen(false)
                onChangeLanguage?.('en-US')
            },
        },
    ]

    return (
        <header
            className={s.titleBar}
            onDoubleClick={handleToggleMaximise}
            data-tauri-drag-region
        >
            <div className={s.left}>
                <div className={s.logo}>
                    {isDetachedWindow && titleIcon ? titleIcon : <AppLogo size={18} />}
                </div>
                <div className={s.title}>
                    {isDetachedWindow && activeTitle ? activeTitle : 'xTerminal'}
                </div>
            </div>

            <div className={s.center} data-tauri-drag-region>
                {!isDetachedWindow && activeTitle && (
                    <span className={s.centerText} data-tauri-drag-region>
                        {activeTitle}
                    </span>
                )}
            </div>

            <div className={s.right}>
                <div className={s.quickActions}>
                    {isDetachedWindow && onRestoreToMain && (
                        <Tooltip title={t('restoreToMainTab', '还原回主窗口标签页')}>
                            <Button
                                size="small"
                                type="text"
                                icon={<CornerDownLeft size={13} strokeWidth={1.8} />}
                                onClick={onRestoreToMain}
                            />
                        </Tooltip>
                    )}

                    {!isDetachedWindow && handleToggleSidebar && (
                        <Tooltip title={isSidebarOpen ? t('collapseSidebar') : t('expandSidebar')}>
                            <Button
                                size="small"
                                type={isSidebarOpen ? 'primary' : 'text'}
                                icon={<PanelLeft size={13} strokeWidth={1.8} />}
                                onClick={handleToggleSidebar}
                            />
                        </Tooltip>
                    )}

                    {onChangeLanguage && (
                        <Dropdown
                            menu={{
                                items: langMenuItems,
                                selectedKeys: [language],
                                onClick: () => setLangDropdownOpen(false),
                            }}
                            trigger={['click']}
                            open={langDropdownOpen}
                            onOpenChange={setLangDropdownOpen}
                            placement="bottomRight"
                        >
                            <Tooltip
                                title={langDropdownOpen ? null : t('switchLanguage')}
                                open={langDropdownOpen ? false : undefined}
                                destroyTooltipOnHide
                            >
                                <Button
                                    size="small"
                                    type={langDropdownOpen ? 'default' : 'text'}
                                    icon={<Languages size={13} strokeWidth={1.8} />}
                                />
                            </Tooltip>
                        </Dropdown>
                    )}

                    {onToggleTheme && (
                        <Tooltip title={isCurrentDark ? t('switchToLight') : t('switchToDark')}>
                            <Button
                                size="small"
                                type="text"
                                icon={isCurrentDark ? <Sun size={13} strokeWidth={1.8} /> : <Moon size={13} strokeWidth={1.8} />}
                                onClick={onToggleTheme}
                            />
                        </Tooltip>
                    )}

                    <Tooltip title={isAlwaysOnTop ? t('unpinWindow') : t('pinWindow')}>
                        <Button
                            size="small"
                            type={isAlwaysOnTop ? 'primary' : 'text'}
                            icon={<Pin size={13} strokeWidth={1.8} />}
                            onClick={handleToggleAlwaysOnTop}
                        />
                    </Tooltip>

                    {onOpenSettings && (
                        <Tooltip title={t('settings')}>
                            <Button
                                size="small"
                                type="text"
                                icon={<Settings size={13} strokeWidth={1.8} />}
                                onClick={onOpenSettings}
                            />
                        </Tooltip>
                    )}
                </div>

                <div className={s.controls}>
                    <button
                        type="button"
                        className={s.controlBtn}
                        title={t('minimise')}
                        onClick={handleMinimise}
                        aria-label={t('minimise')}
                    >
                        <Minus size={13} strokeWidth={1.5} />
                    </button>

                    <button
                        type="button"
                        className={s.controlBtn}
                        title={isMaximised ? t('restore') : t('maximise')}
                        onClick={handleToggleMaximise}
                        aria-label={isMaximised ? t('restore') : t('maximise')}
                    >
                        {isMaximised ? <Copy size={11} strokeWidth={1.5} /> : <Square size={11} strokeWidth={1.5} />}
                    </button>

                    <button
                        type="button"
                        className={`${s.controlBtn} ${s.close}`}
                        title={t('close')}
                        onClick={handleClose}
                        aria-label={t('close')}
                    >
                        <X size={14} strokeWidth={1.5} />
                    </button>
                </div>
            </div>
        </header>
    )
}

export default TitleBar
