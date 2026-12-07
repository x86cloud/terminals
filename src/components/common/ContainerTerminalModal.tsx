import { useEffect, useRef, useState, useCallback } from 'react'
import { Modal, Inline, Tag, Button, Tooltip, Select, Input, toast } from '@/components/ui'
import { useTranslation } from 'react-i18next'
import {
    Terminal as TerminalIcon,
    RotateCw,
    Eraser,
    X,
    Copy,
} from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { API, subscribe } from '@/api'
import ContainerFilePanel from '@/components/common/ContainerFilePanel'
import { base64ToBytes, copyText } from '@/utils'
import { getCachedSettings } from '@/utils/theme'
import { useTheme } from '@/contexts/ThemeContext'
import { getTerminalTheme } from '@/theme'
import type { AppSettings } from '@/types'

export interface ContainerExecTarget {
    type: 'docker' | 'k8s'
    serverId: string
    title: string
    // Docker 专属属性
    containerId?: string
    // K8s 专属属性
    namespace?: string
    podName?: string
    containerName?: string
    image?: string
}

interface Props {
    open: boolean
    onClose: () => void
    target: ContainerExecTarget | null
}

export default function ContainerTerminalModal({ open, onClose, target }: Props) {
    const { t } = useTranslation('common')
    const { isDark } = useTheme()
    const [termSettings, setTermSettings] = useState(() => {
        const cached = getCachedSettings()
        return {
            terminalTheme: cached.terminalTheme || 'auto',
            fontFamily: cached.fontFamily || 'Consolas',
            fontSize: Number(cached.fontSize) || 13.5,
        }
    })

    useEffect(() => {
        if (!open) return
        const cached = getCachedSettings()
        setTermSettings({
            terminalTheme: cached.terminalTheme || 'auto',
            fontFamily: cached.fontFamily || 'Consolas',
            fontSize: Number(cached.fontSize) || 13.5,
        })
    }, [open])

    useEffect(() => {
        return subscribe('settings:changed', (remote: AppSettings) => {
            if (!remote) return
            setTermSettings({
                terminalTheme: remote.terminalTheme || 'auto',
                fontFamily: remote.fontFamily || 'Consolas',
                fontSize: Number(remote.fontSize) || 13.5,
            })
        })
    }, [])

    const resolvedTermTheme = getTerminalTheme(isDark, termSettings.terminalTheme)
    const resolvedFontFamily = termSettings.fontFamily
        ? `${termSettings.fontFamily}, Consolas, "Courier New", monospace`
        : 'Consolas, "Courier New", monospace, "Cascadia Mono", "JetBrains Mono"'
    const resolvedFontSize = Number.isFinite(termSettings.fontSize) && termSettings.fontSize >= 8 ? termSettings.fontSize : 13.5

    useEffect(() => {
        const term = termRef.current
        if (!term) return
        term.options.theme = resolvedTermTheme
        term.options.fontFamily = resolvedFontFamily
        term.options.fontSize = resolvedFontSize
        try {
            fitRef.current?.fit()
        } catch {
            /* ignore */
        }
    }, [resolvedTermTheme, resolvedFontFamily, resolvedFontSize])
    const hostRef = useRef<HTMLDivElement>(null)
    const termRef = useRef<Terminal | null>(null)
    const fitRef = useRef<FitAddon | null>(null)
    const execIdRef = useRef<string | null>(null)
    const activeTypeRef = useRef<'docker' | 'k8s' | null>(null)
    const connectSeqRef = useRef(0)
    const mountedRef = useRef(true)
    const unsubsRef = useRef<Array<() => void>>([])
    const targetRef = useRef<ContainerExecTarget | null>(target)
    targetRef.current = target

    const [status, setStatus] = useState<'connecting' | 'connected' | 'closed'>('connecting')
    const [shellPreset, setShellPreset] = useState<string>('/bin/sh')
    const [customShell, setCustomShell] = useState<string>('/bin/bash')

    const resolvedShell = (shellPreset === 'custom' ? customShell.trim() : shellPreset) || '/bin/sh'

    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
        }
    }, [])

    // 清理并断开终端会话
    const cleanSession = useCallback(() => {
        connectSeqRef.current += 1
        unsubsRef.current.forEach((u) => u())
        unsubsRef.current = []
        if (execIdRef.current) {
            const id = execIdRef.current
            const kind = activeTypeRef.current || target?.type
            execIdRef.current = null
            activeTypeRef.current = null
            if (kind === 'docker') {
                API.dockerExecClose(id).catch(() => undefined)
            } else if (kind === 'k8s') {
                API.k8sExecClose(id).catch(() => undefined)
            }
        }
    }, [target?.type])

    // 建立终端连接
    const connectTerminal = useCallback(async (shellOverride?: string) => {
        if (!open || !target || !target.serverId) return

        cleanSession()
        const seq = ++connectSeqRef.current
        const shellCmd = (shellOverride ?? resolvedShell).trim() || '/bin/sh'
        setStatus('connecting')

        if (termRef.current) {
            termRef.current.reset()
        }

        try {
            const cols = termRef.current?.cols || 120
            const rows = termRef.current?.rows || 32
            let execId = ''

            if (target.type === 'docker') {
                if (!target.containerId) {
                    throw new Error(t('missingDockerContainerId', '未指定 Docker 容器 ID'))
                }
                execId = await API.dockerExecStart(
                    target.serverId,
                    target.containerId,
                    shellCmd,
                    cols,
                    rows
                )
            } else if (target.type === 'k8s') {
                if (!target.namespace || !target.podName || !target.containerName) {
                    throw new Error(t('missingK8sPodParams', '缺少 Kubernetes Pod 容器参数'))
                }
                execId = await API.k8sExecStart(
                    target.serverId,
                    target.namespace,
                    target.podName,
                    target.containerName,
                    shellCmd,
                    cols,
                    rows
                )
            }

            if (!mountedRef.current || connectSeqRef.current !== seq) {
                if (execId) {
                    if (target.type === 'docker') {
                        API.dockerExecClose(execId).catch(() => undefined)
                    } else if (target.type === 'k8s') {
                        API.k8sExecClose(execId).catch(() => undefined)
                    }
                }
                return
            }

            execIdRef.current = execId
            activeTypeRef.current = target.type

            // 获得会话 ID 后立即注册事件监听，确保初始欢迎信息与提示符不丢失
            unsubsRef.current.forEach((u) => u())
            unsubsRef.current = []

            const eventPrefix = target.type === 'docker' ? 'docker:terminal' : 'k8s:terminal'
            const offData = subscribe(`${eventPrefix}:data:${execId}`, (payload: string) => {
                if (connectSeqRef.current !== seq) return
                if (termRef.current && payload) {
                    try {
                        const bytes = base64ToBytes(payload)
                        termRef.current.write(bytes)
                    } catch {
                        /* ignore */
                    }
                }
            })
            const offClosed = subscribe(`${eventPrefix}:closed:${execId}`, (reason: string) => {
                if (connectSeqRef.current !== seq) return
                setStatus('closed')
                termRef.current?.writeln(`\r\n\x1b[33m[${t('sessionExited', '会话已退出')}] ${reason || t('containerClosed', '容器终端已关闭')}\x1b[0m\r\n`)
            })
            unsubsRef.current = [offData, offClosed]

            setStatus('connected')
            if (termRef.current) {
                termRef.current.focus()
            }
        } catch (err: any) {
            if (!mountedRef.current || connectSeqRef.current !== seq) return
            setStatus('closed')
            termRef.current?.writeln(`\r\n\x1b[31m[${t('connectFailed', '连接终端失败')}] ${err?.message || err}\x1b[0m\r\n`)
        }
    }, [open, target, resolvedShell, cleanSession, t])

    // 初始化 Terminal 实例
    useEffect(() => {
        if (!open || !target) return

        let resizeObserver: ResizeObserver | null = null

        const timer = setTimeout(() => {
            const host = hostRef.current
            if (!host) return

            const term = new Terminal({
                fontFamily: resolvedFontFamily,
                fontSize: resolvedFontSize,
                lineHeight: 1.25,
                cursorBlink: true,
                scrollback: 10000,
                theme: resolvedTermTheme,
            })
            const fit = new FitAddon()
            term.loadAddon(fit)
            term.loadAddon(new WebLinksAddon())

            term.open(host)
            termRef.current = term
            fitRef.current = fit

            try {
                fit.fit()
            } catch {
                /* ignore */
            }

            // 监听用户输入
            term.onData((data) => {
                const cur = targetRef.current
                if (execIdRef.current && cur) {
                    if (cur.type === 'docker') {
                        API.dockerExecWrite(execIdRef.current, data).catch(() => undefined)
                    } else if (cur.type === 'k8s') {
                        API.k8sExecWrite(execIdRef.current, data).catch(() => undefined)
                    }
                }
            })

            // 监听尺寸改变
            term.onResize(({ cols, rows }) => {
                const cur = targetRef.current
                if (execIdRef.current && cur) {
                    if (cur.type === 'docker') {
                        API.dockerExecResize(cur.serverId, execIdRef.current, cols, rows).catch(() => undefined)
                    } else if (cur.type === 'k8s') {
                        API.k8sExecResize(execIdRef.current, cols, rows).catch(() => undefined)
                    }
                }
            })

            // 快捷键复制与粘贴支持
            term.attachCustomKeyEventHandler((e: KeyboardEvent) => {
                if (e.type !== 'keydown') return true
                const isMac = /mac/i.test(navigator.userAgent)
                const ctrlOrCmd = isMac ? e.metaKey : e.ctrlKey

                if (ctrlOrCmd && (e.key === 'c' || e.key === 'C')) {
                    if (term.hasSelection()) {
                        void copyText(term.getSelection())
                        return false
                    }
                }
                if (ctrlOrCmd && (e.key === 'v' || e.key === 'V')) {
                    navigator.clipboard
                        .readText()
                        .then((text) => {
                            const cur = targetRef.current
                            if (text && execIdRef.current && cur) {
                                if (cur.type === 'docker') {
                                    API.dockerExecWrite(execIdRef.current, text).catch(() => undefined)
                                } else if (cur.type === 'k8s') {
                                    API.k8sExecWrite(execIdRef.current, text).catch(() => undefined)
                                }
                            }
                        })
                        .catch(() => undefined)
                    return false
                }
                return true
            })

            // 尺寸自适应观察器
            resizeObserver = new ResizeObserver(() => {
                try {
                    fit.fit()
                } catch {
                    /* ignore */
                }
            })
            resizeObserver.observe(host)

            // 发起连接
            connectTerminal()
        }, 60)

        return () => {
            clearTimeout(timer)
            cleanSession()
            if (resizeObserver) resizeObserver.disconnect()
            if (termRef.current) {
                termRef.current.dispose()
                termRef.current = null
            }
        }
    }, [open, target?.type, target?.serverId, target?.containerId, target?.namespace, target?.podName, target?.containerName])

    // 动态同步深浅色主题
    useEffect(() => {
        if (termRef.current) {
            termRef.current.options.theme = getTerminalTheme(isDark)
        }
    }, [isDark])

    const handleClear = () => {
        termRef.current?.clear()
        termRef.current?.focus()
    }

    const handleCopy = async () => {
        if (termRef.current && termRef.current.hasSelection()) {
            const ok = await copyText(termRef.current.getSelection())
            if (ok) {
                toast.success(t('copiedSelected', '已复制选中终端内容'))
            }
        } else {
            toast.info(t('selectTextFirst', '请先用鼠标划选终端文本内容'))
        }
    }

    if (!target) return null

    return (
        <Modal
            open={open}
            centered
            closable={false}
            title={
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingRight: 4 }}>
                    <Inline gap={10} wrap>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <div
                                style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: '50%',
                                    background:
                                        status === 'connected'
                                            ? 'var(--ok, #52c41a)'
                                            : status === 'connecting'
                                                ? 'var(--warn, #faad14)'
                                                : 'var(--danger, #f5222d)',
                                    boxShadow:
                                        status === 'connected'
                                            ? '0 0 6px var(--ok, #52c41a)'
                                            : undefined,
                                }}
                            />
                            <TerminalIcon size={16} color="var(--accent)" />
                            <span style={{ fontWeight: 600, fontSize: 14 }}>{t('containerTerminal', '容器终端 (Exec)')}</span>
                        </div>

                        <Tag tone={target.type === 'docker' ? 'blue' : 'purple'}>
                            {target.type === 'docker' ? 'Docker' : 'Kubernetes'}
                        </Tag>

                        <span style={{ fontWeight: 500, fontSize: 13, color: 'var(--text)' }}>
                            {target.title}
                        </span>

                        <Select
                            size="sm"
                            value={shellPreset}
                            style={{ width: 110, fontFamily: 'var(--font-mono)' }}
                            onValueChange={(val: string) => {
                                setShellPreset(val)
                                if (val !== 'custom') {
                                    void connectTerminal(val)
                                }
                            }}
                            options={[
                                { label: '/bin/sh', value: '/bin/sh' },
                                { label: '/bin/bash', value: '/bin/bash' },
                                { label: '/bin/ash', value: '/bin/ash' },
                                { label: '/bin/zsh', value: '/bin/zsh' },
                                { label: t('customShell', '自定义'), value: 'custom' },
                            ]}
                        />
                        {shellPreset === 'custom' && (
                            <Input
                                size="sm"
                                value={customShell}
                                onValueChange={setCustomShell}
                                onPressEnter={() => void connectTerminal(customShell)}
                                placeholder="/bin/bash"
                                style={{ width: 120, fontFamily: 'var(--font-mono)' }}
                            />
                        )}
                    </Inline>

                    <Inline gap={6}>
                        <Tooltip content={t('copySelected', '复制选中内容')}>
                            <Button size="sm" icon={<Copy size={12} />} onClick={handleCopy} />
                        </Tooltip>
                        <Tooltip content={t('clearScreen', '清空终端屏幕')}>
                            <Button size="sm" icon={<Eraser size={12} />} onClick={handleClear} />
                        </Tooltip>
                        <Tooltip content={t('reconnect', '重新连接')}>
                            <Button size="sm" icon={<RotateCw size={12} />} onClick={() => void connectTerminal()} />
                        </Tooltip>
                        <Tooltip content={t('closeTerminal', '关闭终端')}>
                            <Button size="sm" icon={<X size={13} />} onClick={onClose} />
                        </Tooltip>
                    </Inline>
                </div>
            }
            width="85vw"
            styles={{
                body: {
                    padding: 0,
                    height: '75vh',
                    backgroundColor: resolvedTermTheme.background,
                    overflow: 'hidden',
                },
            }}
            footer={null}
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            destroyOnClose
        >
            <div
                style={{
                    display: 'flex',
                    width: '100%',
                    height: '100%',
                    minWidth: 0,
                    overflow: 'hidden',
                }}
            >
                <div
                    ref={hostRef}
                    style={{
                        flex: 1,
                        minWidth: 0,
                        height: '100%',
                        padding: '8px 12px',
                        boxSizing: 'border-box',
                        backgroundColor: 'inherit',
                    }}
                />
                <div
                    style={{
                        flex: '0 0 400px',
                        width: 400,
                        height: '100%',
                        borderLeft: '1px solid var(--border)',
                        overflow: 'hidden',
                    }}
                >
                    <ContainerFilePanel open={open} target={target} />
                </div>
            </div>
        </Modal>
    )
}
