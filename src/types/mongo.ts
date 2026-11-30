import type { ReconnectUiState } from './server'

export interface MongoSessionInfo {
    id: string
    serverId: string
    title: string
    host: string
    port: number
    connected: boolean
    reconnectState?: ReconnectUiState
    database: string
    topology: string
    version: string
}

// 连接字符串解析结果
export interface MongoURIInfo {
    scheme: string
    hosts: string[]
    username: string
    password: string
    database: string
    authSource: string
    authMech: string
    replicaSet: string
    tls: boolean
    srv: boolean
    options: Record<string, string>
}

// 健康检查 / 探活
export interface MongoHealthInfo {
    ok: boolean
    latencyMs: number
    topology?: string
    version?: string
    primary?: boolean
    setName?: string
    isWritablePrimary?: boolean
    hosts?: string[]
    error?: string
}

// 数据库 / 集合条目
export interface MongoDatabaseInfo {
    name: string
    sizeOnDisk: number
    empty: boolean
}

export interface MongoCollectionInfo {
    name: string
    type: string
    hasValidator?: boolean
    capped?: boolean
}

export interface MongoCollectionStats {
    count: number
    size: number
    avgObjSize: number
    storageSize: number
    totalIndexSize: number
    nindexes: number
}

// 查询构建器
export interface MongoQuerySpec {
    database: string
    collection: string
    filter: string
    projection: string
    sort: string
    limit: number
    skip: number
    hint: string
    collation: string
}

export interface MongoFindResult {
    documents: string[]
    count: number
    total: number
    durationMs: number
}

// 数据模型映射（Schema 推断）
export interface MongoFieldInfo {
    field: string
    type: string
    types: string[]
    count: number
    presence: number
    required: boolean
}

// Schema 验证
export interface MongoValidatorInfo {
    validator: string
    validationLevel: string
    validationAction: string
}

export interface MongoValidationResult {
    valid: boolean
    error?: string
}

// 索引
export interface MongoIndexInfo {
    name: string
    key: string
    unique: boolean
    sparse: boolean
    expireAfterSeconds?: number
    partialFilterExpression?: string
}

// 聚合 / 命令
export interface MongoAggregateResult {
    documents: string[]
    count: number
    durationMs: number
}

// 批量写
export interface MongoBulkOp {
    type: 'insert' | 'update' | 'updateMany' | 'replace' | 'delete' | 'deleteMany'
    filter: string
    document: string
    upsert: boolean
}

export interface MongoBulkResult {
    requested: number
    inserted: number
    matched: number
    modified: number
    deleted: number
    upserted: number
    error?: string
}

// 事务
export interface MongoTxOp {
    type: 'insert' | 'update' | 'updateMany' | 'replace' | 'delete' | 'deleteMany'
    database: string
    collection: string
    filter: string
    document: string
    upsert: boolean
}

export interface MongoTxResult {
    results: Array<Record<string, any>>
    committed: boolean
    durationMs: number
    error?: string
}

// 用户与角色管理
export interface MongoRoleItem {
    role: string
    db: string
}

export interface MongoUserInfo {
    user: string
    db: string
    roles: MongoRoleItem[]
    customData?: Record<string, any>
}

export interface MongoCreateUserReq {
    user: string
    pwd: string
    db: string
    roles: MongoRoleItem[]
}

export interface MongoUpdateUserReq {
    user: string
    db: string
    pwd?: string
    roles?: MongoRoleItem[]
}

// 高级集合创建选项
export interface MongoCreateCollOptions {
    name: string
    capped?: boolean
    size?: number
    max?: number
    isTimeseries?: boolean
    timeField?: string
    metaField?: string
    granularity?: string
}

// 集合克隆请求
export interface MongoCloneCollReq {
    sourceDb: string
    sourceColl: string
    targetDb: string
    targetColl: string
    copyData: boolean
}

// 慢查询分析
export interface MongoSlowQueryItem {
    ts?: string
    millis: number
    op: string
    ns: string
    command?: Record<string, any>
    docsExamined?: number
    keysExamined?: number
    nreturned?: number
    responseLength?: number
    client?: string
    raw: string
}

// 性能监控
export interface MongoServerStatus {
    host: string
    version: string
    uptime: number
    process: string
    connections?: any
    network?: any
    opcounters?: any
    mem?: any
    globalLock?: any
    wiredTiger?: any
    extra_info?: any
    [key: string]: any
    client: {
        ops: number
        failures: number
        slowOps: number
        avgMs: number
        totalMs: number
    }
}

// 变更流事件
export interface MongoChangeEvent {
    watchKey: string
    operation: string
    ns: string
    document: string
    ts: number
    error?: string
}
