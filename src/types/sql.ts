import type { ReconnectUiState } from './server'

export interface MysqlSessionInfo {
    id: string
    serverId: string
    title: string
    host: string
    port: number
    connected: boolean
    reconnectState?: ReconnectUiState
    database: string
}

export interface PostgresSessionInfo {
    id: string
    serverId: string
    title: string
    host: string
    port: number
    connected: boolean
    reconnectState?: ReconnectUiState
    database: string
    schema?: string
}

export interface MysqlQueryResult {
    columns: string[]
    rows: Record<string, any>[]
    rowCount?: number
    affected: number
}

export interface MysqlIndexInfo {
    Table: string
    Non_unique: number
    Key_name: string
    Column_name: string
    Seq_in_index: number
    Index_type: string
}

export interface MysqlUserInfo {
    User: string
    Host: string
    locked: any
    expired: any
}

export interface MysqlSchemaTable {
    name: string
    columns: { name: string; type: string; key: string }[]
}

export interface MysqlForeignKey {
    fromTable: string
    fromColumn: any
    toTable: string
    toColumn: any
    name: any
}

export interface MysqlSchema {
    tables: MysqlSchemaTable[]
    foreignKeys: MysqlForeignKey[]
}

export interface SqliteSessionInfo {
    id: string
    serverId: string
    title: string
    path: string
    connected: boolean
    size: number
}

// 表/视图条目
export interface SqliteTableInfo {
    name: string
    type: string // table | view
}

// 列结构
export interface SqliteColumnInfo {
    cid: number
    name: string
    type: string
    notnull: number
    default: any
    pk: number
}

// 索引信息
export interface SqliteIndexInfo {
    seq: number
    name: string
    unique: number
    origin: string
    partial: string
}

export interface SqliteQueryResult {
    columns: string[]
    rows: Record<string, any>[]
    rowCount: number
    affected: number
}

export interface SqliteInfo {
    path: string
    size: number
}

export interface SqliteSchemaTable {
    name: string
    columns: { name: string; type: string; key: string }[]
}

export interface SqliteForeignKey {
    fromTable: string
    fromColumn: any
    toTable: string
    toColumn: any
    name: any
}

export interface SqliteSchema {
    tables: SqliteSchemaTable[]
    foreignKeys: SqliteForeignKey[]
}
