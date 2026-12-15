import type { ReconnectUiState } from './server'

export interface DockerSessionInfo {
    id: string
    serverId: string
    title: string
    endpointType: 'unix' | 'tcp' | 'ssh'
    target: string
    connected: boolean
    reconnectState?: ReconnectUiState
}

export interface DockerComposeDeployReq {
    id?: string
    projectName: string
    yamlContent: string
    envVars: { [_ in string]?: string } | null
    forcePull: boolean
    recreate: boolean
    removeOrphans?: boolean
}

export interface DockerComposeServiceInfo {
    serviceName: string
    containerId: string
    shortId: string
    containerName: string
    image: string
    state: string
    status: string
    ports: string
    health: string
}

export interface DockerComposeStackInfo {
    uuid?: string
    name: string
    status: string
    runningServices: number
    totalServices: number
    services: DockerComposeServiceInfo[] | null
    configFiles: string
    yamlContent: string
    createdAt: string
}

export interface DockerPortMapping {
    ip?: string
    privatePort: number
    publicPort?: number
    type: string
}

export interface DockerContainerInfo {
    id: string
    shortId: string
    names: string[] | null
    name: string
    image: string
    imageId: string
    command: string
    created: number
    state: string
    status: string
    ports: DockerPortMapping[] | null
    portStr: string
    ipAddress: string
    sizeRw?: number
    sizeRootFs?: number
    labels?: { [_ in string]?: string } | null
}

export interface DockerCreateContainerReq {
    name: string
    image: string
    cmd?: string[] | null
    env?: string[] | null
    ports?: string[] | null
    volumes?: string[] | null
    restartPolicy?: string
    autoRemove?: boolean
    networkMode?: string
    memoryLimit?: number
    cpuShares?: number
    labels?: { [_ in string]?: string } | null
}

export interface DockerImageInfo {
    id: string
    shortId: string
    repoTags: string[] | null
    repository: string
    tag: string
    size: number
    sizeStr: string
    created: number
    containers: number
    labels?: { [_ in string]?: string } | null
}

export interface DockerNetworkInfo {
    id: string
    shortId: string
    name: string
    driver: string
    scope: string
    internal: boolean
    enableIPv6: boolean
    subnet: string
    gateway: string
    containers?: { [_ in string]?: string } | null
    labels?: { [_ in string]?: string } | null
}

export interface DockerOverview {
    connected: boolean
    serverVersion: string
    apiVersion: string
    os: string
    arch: string
    kernelVersion: string
    operatingSystem: string
    ncpu: number
    memTotal: number
    containersTotal: number
    containersRunning: number
    containersPaused: number
    containersStopped: number
    imagesTotal: number
    composeTotal: number
    volumesTotal: number
    networksTotal: number
    dockerRootDir: string
    storageDriver: string
    endpointType: string
    endpointTarget: string
}

export interface DockerPruneReport {
    containersDeleted: string[] | null
    imagesDeleted: string[] | null
    volumesDeleted: string[] | null
    networksDeleted: string[] | null
    spaceReclaimed: number
    spaceReclaimedStr: string
}

export interface DockerVolumeInfo {
    name: string
    driver: string
    scope: string
    mountpoint: string
    createdAt: string
    labels?: { [_ in string]?: string } | null
    size?: number
    refCount?: number
}

export interface DockerComposeRecord {
    id: string
    serverId: string
    projectName: string
    yamlContent: string
    envVars: { [_ in string]?: string } | null
    createdAt: string
    updatedAt: string
}

export interface DockerAiGenerateComposeReq {
    requestId: string
    serverId: string
    prompt: string
    selectedImages: string[]
    selectedNetworks: string[]
    selectedVolumes: string[]
    mode: 'create' | 'modify'
    currentYaml: string
    currentProjectName: string
}

export interface DockerAiComposeResult {
    projectName: string
    yamlContent: string
}

export interface ContainerFileEntry {
    name: string
    path: string
    isDir: boolean
    isSymlink: boolean
    linkTarget: string
    size: number
    mode: string
    mtime: number
}

export interface ContainerDirListing {
    path: string
    entries: ContainerFileEntry[]
}
