export type SshDisconnectCode =
    | 'keepalive_timeout'
    | 'remote_disconnect'
    | 'transport_error'
    | 'shell_exit'
    | 'unknown'

export interface SshDisconnectedEvent {
    sessionId: string
    code: SshDisconnectCode
    reason: string
    normalExit: boolean
}

export interface SessionInfo {
    id: string
    serverId: string
    title: string
    host: string
    port: number
    username: string
    connected: boolean
    homeDir: string
    reconnectState?: 'connected' | 'reconnecting' | 'disconnected'
}

export interface FileItem {
    name: string
    path: string
    isDir: boolean
    isLink: boolean
    size: number
    mode: string
    modTime: number
}

export interface DirListing {
    path: string
    parent: string
    items: FileItem[]
}

export type TransferStatus = 'running' | 'done' | 'error' | 'canceled'

export interface Transfer {
    id: string
    sessionId: string
    kind: 'upload' | 'download'
    name: string
    localPath: string
    remotePath: string
    size: number
    transferred: number
    status: TransferStatus
    error: string
    startedAt: number
    updatedAt: number
}

export interface UploadEstimate {
    totalSize: number
    fileCount: number
    folderCount: number
    remoteFree: number
    remoteTotal: number
    isInsufficient: boolean
    supported: boolean
}

export interface SSHDiskInfo {
    mount: string
    filesystem: string
    fsType: string
    total: number
    used: number
    available: number
    usagePercent: number
    isVirtual: boolean
}

export interface SSHCPUInfo {
    usagePercent: number
    cores: number
    loadAvg: number[]
}

export interface SSHMemInfo {
    total: number
    used: number
    free: number
    available: number
    usagePercent: number
    swapTotal: number
    swapUsed: number
}

export interface SSHNetInfo {
    name: string
    ip: string
    rxBytes: number
    txBytes: number
    isLoopback: boolean
    isVirtual: boolean
}

export interface SSHDashboardInfo {
    hostname: string
    os: string
    uptime: string
    cpu: SSHCPUInfo
    mem: SSHMemInfo
    disks: SSHDiskInfo[]
    nets: SSHNetInfo[]
}

export interface SSHProcessInfo {
    pid: number
    user: string
    cpu: number
    mem: number
    rss: number
    command: string
}

export interface SSHServiceInfo {
    name: string
    load: string
    active: string
    sub: string
    description: string
}

export interface SSHCronItem {
    id: string
    expression: string
    command: string
    enabled: boolean
    comment: string
}
