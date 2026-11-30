import type { ReconnectUiState } from './server'

export interface MqttSessionInfo {
    id: string
    serverId: string
    title: string
    host: string
    port: number
    username: string
    clientId: string
    connected: boolean
    reconnectState?: ReconnectUiState
}

export interface MqttMessage {
    id?: string
    dir: 'in' | 'out'
    topic: string
    payload: string
    qos: number
    retained: boolean
    ts: number
}

export interface MqttSubscription {
    topic: string
    qos: number
}

/* ----------------------------- API 调试工具 ----------------------------- */

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export interface ApiHeader {
    name: string
    value: string
    enabled: boolean
}

export interface ApiAuth {
    type: 'none' | 'basic' | 'bearer'
    username: string
    password: string
    token: string
}

export interface ApiRequest {
    method: ApiMethod
    url: string
    headers: ApiHeader[]
    body: string
    timeoutMs: number
    insecureTLS: boolean
    followRedirects: boolean
    auth: ApiAuth
}

export interface ApiResponse {
    status: string
    statusCode: number
    proto: string
    headers: Record<string, string>
    body: string
    durationMs: number
    size: number
    error: string
}

export interface SavedApiItem {
    id: string
    name: string
    isFolder?: false
    mode?: ApiMode
    method: ApiMethod
    url: string
    params?: ApiHeader[]
    headers?: ApiHeader[]
    bodyType?: string
    body?: string
    auth?: ApiAuth
    timeoutMs?: number
    insecureTLS?: boolean
    followRedirects?: boolean
    wsProtocols?: string
    createdAt: number
    updatedAt: number
}

export interface ApiFolderNode {
    id: string
    name: string
    isFolder: true
    children: (ApiFolderNode | SavedApiItem)[]
    createdAt: number
    updatedAt: number
}

export type ApiTreeNode = ApiFolderNode | SavedApiItem

export type ApiMode = 'http' | 'ws'

export type WsStatus = 'idle' | 'connecting' | 'open' | 'closed' | 'error'

export interface WsConnectResult {
    id: string
    url: string
    status: string
    error: string
}

export interface WsMessage {
    dir: 'in' | 'out' | 'sys'
    payload: string
    type: 'text' | 'binary' | 'system'
    ts: number
    error?: string
}
