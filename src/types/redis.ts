import type { ReconnectUiState } from './server'

export type RedisValueType = 'string' | 'list' | 'set' | 'hash' | 'zset' | 'stream'

export interface RedisKeyItem {
    key: string
    type: RedisValueType
    ttl: number
}

export interface RedisKeysResult {
    cursor: string
    keys: (string | RedisKeyItem)[]
}

export interface RedisValue {
    key?: string
    type: RedisValueType
    value: any
    ttl: number
    size?: number
    truncated?: boolean
    loadedCount?: number
    rawJson?: any
}

export interface RedisSessionInfo {
    id: string
    serverId: string
    title: string
    host: string
    port: number
    connected: boolean
    reconnectState?: ReconnectUiState
    db: number
    dbSize: number
    mode?: string        // single | sentinel | cluster
    breaker?: string     // closed | open | half-open
    serialization?: string
}

export type RedisMode = 'single' | 'sentinel' | 'cluster'
export type RedisSerialization = 'none' | 'json'

export interface RedisConfig {
    mode: RedisMode
    sentinels: string
    masterName: string
    clusterNodes: string
    username: string
    serialization: RedisSerialization
    poolSize: number
    minIdleConns: number
    maxIdleConns: number
    poolTimeout: number
    connMaxIdleTime: number
    connMaxLifetime: number
    dialTimeout: number
    readTimeout: number
    writeTimeout: number
    maxRetries: number
    minRetryBackoff: number
    maxRetryBackoff: number
    breakerThreshold: number
    breakerCooldown: number
}

export interface RedisCmdResult {
    result: string
    error: string
}

export interface RedisPipelineResult {
    results: RedisCmdResult[]
    error: string
}

export interface RedisTransactionResult {
    results: RedisCmdResult[]
    aborted: boolean
    error: string
}

export interface RedisPubsubMessage {
    channel: string
    pattern: string
    payload: string
}

export interface RedisKeyspaceMessage {
    channel: string
    key: string
    event: string
    payload: string
}

export interface RedisMonitorInfo {
    breaker: string
    hits: number
    misses: number
    timeouts: number
    totalConns: number
    idleConns: number
    staleConns: number
    mode: string
    serialization: string
    version?: string
    memoryUsed?: string
    uptimeDays?: string
    connectedClients?: string
}

export interface RedisSlowLogEntry {
    id: number
    timestamp: number
    duration: number
    command: string
    client: string
}

export interface RedisQueueItem {
    id: string
    payload: any
    empty?: boolean
}
