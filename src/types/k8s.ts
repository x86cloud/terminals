export interface K8sSessionInfo {
    id: string
    serverId: string
    title: string
    apiServer: string
    namespace?: string
    connected: boolean
}

export interface K8sConfigMapInfo {
    name: string
    namespace: string
    dataCount: number
    data?: { [_ in string]?: string } | null
    createdAt: string
}

export interface K8sContainerSummary {
    name: string
    image: string
    ready: boolean
    state: string
    reason?: string
    restartCount: number
    isInit?: boolean
}

export interface K8sDeploymentInfo {
    name: string
    namespace: string
    replicas: number
    readyReplicas: number
    availableReplicas: number
    updatedReplicas: number
    images: string[] | null
    selector?: { [_ in string]?: string } | null
    createdAt: string
}

export interface K8sIngressInfo {
    name: string
    namespace: string
    ingressClass: string
    hosts: string[] | null
    rules: string[] | null
    createdAt: string
}

export interface K8sNamespaceInfo {
    name: string
    status: string
    createdAt: string
    labels?: { [_ in string]?: string } | null
}

export interface K8sNodeInfo {
    name: string
    status: string
    roles: string
    kubeletVersion: string
    osImage: string
    kernelVersion: string
    internalIp: string
    externalIp: string
    cpuCapacity: string
    memCapacity: string
    podsCapacity: string
    createdAt: string
    labels?: { [_ in string]?: string } | null
}

export interface K8sOverview {
    connected: boolean
    apiServer: string
    gitVersion: string
    platform: string
    nodesTotal: number
    nodesReady: number
    namespacesTotal: number
    podsTotal: number
    podsRunning: number
    deploymentsTotal: number
    servicesTotal: number
    errors?: string[]
}

export interface K8sPVCInfo {
    name: string
    namespace: string
    status: string
    volumeName: string
    capacity: string
    accessModes: string[] | null
    storageClass: string
    createdAt: string
}

export interface K8sPodInfo {
    name: string
    namespace: string
    status: string
    ready: string
    restarts: number
    nodeName: string
    hostIp?: string
    ip: string
    containers: K8sContainerSummary[] | null
    createdAt: string
    age: string
}

export interface K8sSecretInfo {
    name: string
    namespace: string
    type: string
    dataCount: number
    keys: string[] | null
    createdAt: string
}

export interface K8sServiceInfo {
    name: string
    namespace: string
    type: string
    clusterIp: string
    externalIp: string
    ports: string[] | null
    selector?: { [_ in string]?: string } | null
    createdAt: string
}

export interface KubeconfigContextInfo {
    currentContext: string
    contexts: string[]
    clusterHost: string
}

export interface K8sApplyResult {
    kind: string
    name: string
    namespace?: string
    action: 'created' | 'configured' | 'failed'
    message?: string
}

export interface K8sResourceItemSummary {
    kind: string
    name: string
    namespace: string
}

export interface K8sOrchestrationRecord {
    id: string
    serverId: string
    name: string
    namespace: string
    yamlContent: string
    status: string // 'deployed' | 'not_deployed'
    resources: K8sResourceItemSummary[] | null
    resourcesSummary: string
    createdAt: string
    updatedAt: string
}

export interface K8sDeleteResult {
    kind: string
    name: string
    namespace?: string
    action: 'deleted' | 'not_found' | 'failed' | (string & {})
    message?: string
}

export interface K8sAiGenerateYamlReq {
    requestId: string
    serverId: string
    namespace: string
    prompt: string
    selectedKinds: string[]
    selectedConfigMaps: string[]
    selectedSecrets: string[]
    selectedPvcs: string[]
    mode: 'create' | 'modify'
    currentYaml: string
    currentName: string
}

export interface K8sAiYamlResult {
    stackName: string
    yamlContent: string
}
