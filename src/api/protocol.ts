import { invoke } from '@tauri-apps/api/core'
import type {
    ApiAuth,
    ApiHeader,
    ApiRequest,
    ApiResponse,
    MqttSubscription,
    ServerConfig,
    SqliteColumnInfo,
    SqliteIndexInfo,
    SqliteTableInfo,
    WsConnectResult,
} from '../types'

export const protocolApi = {
    // MQTT
    mqttConnect: (id: string): Promise<boolean> => invoke<boolean>('mqtt_connect', { id }),
    mqttClose: (id: string): Promise<void> => invoke<void>('mqtt_close', { id }),
    mqttPublish: (
        id: string,
        topic: string,
        payload: string,
        qos: number,
        retained: boolean
    ): Promise<void> => invoke<void>('mqtt_publish', { id, topic, payload, qos, retained }),
    mqttSubscribe: (id: string, topic: string, qos: number): Promise<void> =>
        invoke<void>('mqtt_subscribe', { id, topic, qos }),
    mqttUnsubscribe: (id: string, topic: string): Promise<void> =>
        invoke<void>('mqtt_unsubscribe', { id, topic }),
    mqttSubscriptions: (id: string): Promise<MqttSubscription[]> =>
        invoke<MqttSubscription[]>('mqtt_subscriptions', { id }).then((r) => r || []),
    mqttTestConnection: (cfg: ServerConfig): Promise<{ connected: boolean; pingMs: number }> =>
        invoke<{ connected: boolean; pingMs: number }>('mqtt_test_connection', { cfg }).then(
            (r) => r || { connected: true, pingMs: 0 }
        ),

    // API & WS
    apiRequest: (req: ApiRequest): Promise<ApiResponse> =>
        invoke<ApiResponse>('api_request', { req }),
    loadApiTree: (): Promise<string> => invoke<string>('load_api_tree'),
    saveApiTree: (content: string): Promise<void> => invoke<void>('save_api_tree', { content }),
    chooseImportApiFile: (): Promise<string> => invoke<string>('choose_import_api_file'),
    chooseExportApiFile: (content: string, defaultName?: string): Promise<string> =>
        invoke<string>('choose_export_api_file', {
            content,
            defaultName: defaultName || 'apis_backup.json',
        }),
    wsConnect: (
        urlOrReq: string | Record<string, any>,
        headers?: ApiHeader[],
        insecureTLS?: boolean,
        auth?: ApiAuth,
        protocols?: string[]
    ): Promise<WsConnectResult> => {
        if (typeof urlOrReq === 'string') {
            return invoke<WsConnectResult>('ws_connect', {
                req: {
                    url: urlOrReq,
                    headers: (headers || []).map((h) => ({
                        name: h.name,
                        value: h.value,
                        enabled: !!h.enabled,
                    })),
                    insecureTLS: !!insecureTLS,
                    auth: auth || { type: 'none', username: '', password: '', token: '' },
                    protocols: protocols || [],
                },
            })
        }
        return invoke<WsConnectResult>('ws_connect', { req: urlOrReq })
    },
    wsSend: (id: string, message: string): Promise<void> =>
        invoke<void>('ws_send', { id, message }),
    wsClose: (id: string): Promise<void> => invoke<void>('ws_close', { id }),

    // SQLite
    sqliteOpenFile: (): Promise<string> => invoke<string>('sqlite_open_file'),
    sqliteConnect: (id: string, filePath: string): Promise<boolean> =>
        invoke<boolean>('sqlite_connect', { id, filePath }),
    sqliteClose: (id: string): Promise<void> => invoke<void>('sqlite_close', { id }),
    sqliteInfo: (id: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('sqlite_info', { id }).then((r) => r || {}),
    sqliteTables: (id: string): Promise<SqliteTableInfo[]> =>
        invoke<SqliteTableInfo[]>('sqlite_tables', { id }).then((r) => r || []),
    sqliteDescribe: (id: string, table: string): Promise<SqliteColumnInfo[]> =>
        invoke<SqliteColumnInfo[]>('sqlite_describe', { id, table }).then((r) => r || []),
    sqliteSelect: (
        id: string,
        table: string,
        limit: number,
        offset: number
    ): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('sqlite_select', { id, table, limit, offset }).then(
            (r) => r || {}
        ),
    sqliteCount: (id: string, table: string): Promise<number> =>
        invoke<number>('sqlite_count', { id, table }),
    sqliteIndexes: (id: string, table: string): Promise<SqliteIndexInfo[]> =>
        invoke<SqliteIndexInfo[]>('sqlite_indexes', { id, table }).then((r) => r || []),
    sqliteRun: (id: string, sqlText: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('sqlite_run', { id, sqlText }).then((r) => r || {}),
    sqliteSchema: (id: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('sqlite_schema', { id }).then((r) => r || {}),
}
