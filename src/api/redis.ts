import { invoke } from '@tauri-apps/api/core'
import type {
    RedisKeysResult,
    RedisMonitorInfo,
    RedisPipelineResult,
    RedisQueueItem,
    RedisSlowLogEntry,
    RedisTransactionResult,
    RedisValue,
    ServerConfig,
} from '../types'

export const redisApi = {
    redisConnect: (id: string): Promise<boolean> => invoke<boolean>('redis_connect', { id }),
    redisTestConnection: (cfg: ServerConfig): Promise<{ connected: boolean; pingMs: number }> =>
        invoke<{ connected: boolean; pingMs: number }>('redis_test_connection', { cfg }).then(
            (r) => r || { connected: true, pingMs: 0 }
        ),
    redisClose: (id: string): Promise<void> => invoke<void>('redis_close', { id }),
    redisSelectDB: (id: string, db: number): Promise<void> =>
        invoke<void>('redis_select_db', { id, db }),
    redisKeys: (id: string, pattern: string, cursor: string): Promise<RedisKeysResult> =>
        invoke<RedisKeysResult>('redis_keys', { id, pattern, cursor }),
    redisGet: (id: string, key: string): Promise<RedisValue> =>
        invoke<RedisValue>('redis_get', { id, key }),
    redisSet: (id: string, key: string, typ: string, val: string, ttl: number, overwrite = false): Promise<void> =>
        invoke<void>('redis_set', { id, key, typ, val, ttl, overwrite }),
    redisDelete: (id: string, key: string): Promise<void> =>
        invoke<void>('redis_delete', { id, key }),
    redisExpire: (id: string, key: string, ttl: number): Promise<void> =>
        invoke<void>('redis_expire', { id, key, ttl }),
    redisRenameKey: (id: string, oldKey: string, newKey: string): Promise<void> =>
        invoke<void>('redis_rename_key', { id, oldKey, newKey }),
    redisRaw: (id: string, cmd: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('redis_raw', { id, cmd }).then((r) => r || {}),
    redisDBSize: (id: string): Promise<number> => invoke<number>('redis_db_size', { id }),
    redisModeInfo: (id: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('redis_mode_info', { id }).then((r) => r || {}),
    redisStringAppend: (id: string, key: string, value: string): Promise<number> =>
        invoke<number>('redis_string_append', { id, key, value }),
    redisHashFieldSet: (id: string, key: string, field: string, value: string): Promise<void> =>
        invoke<void>('redis_hash_field_set', { id, key, field, value }),
    redisHashFieldGet: (id: string, key: string, field: string): Promise<string> =>
        invoke<string>('redis_hash_field_get', { id, key, field }),
    redisHashFieldDel: (id: string, key: string, fields: string[]): Promise<number> =>
        invoke<number>('redis_hash_field_del', { id, key, fields }),
    redisListPush: (id: string, key: string, value: string, left: boolean): Promise<number> =>
        invoke<number>('redis_list_push', { id, key, value, left }),
    redisListPop: (id: string, key: string, left: boolean): Promise<string> =>
        invoke<string>('redis_list_pop', { id, key, left }),
    redisListRemoveAt: (id: string, key: string, index: number, expectedValue: string): Promise<void> =>
        invoke<void>('redis_list_remove_at', { id, key, index, expectedValue }),
    redisSetAdd: (id: string, key: string, members: string[]): Promise<number> =>
        invoke<number>('redis_set_add', { id, key, members }),
    redisSetRem: (id: string, key: string, members: string[]): Promise<number> =>
        invoke<number>('redis_set_rem', { id, key, members }),
    redisZSetAdd: (id: string, key: string, member: string, score: number): Promise<number> =>
        invoke<number>('redis_zset_add', { id, key, member, score }),
    redisZSetRem: (id: string, key: string, members: string[]): Promise<number> =>
        invoke<number>('redis_zset_rem', { id, key, members }),
    redisPipeline: (id: string, commands: string[]): Promise<RedisPipelineResult> =>
        invoke<RedisPipelineResult>('redis_pipeline', { id, commands }),
    redisTransaction: (id: string, watch: string[], commands: string[]): Promise<RedisTransactionResult> =>
        invoke<RedisTransactionResult>('redis_transaction', { id, watch, commands }),
    redisPublish: (id: string, channel: string, message: string): Promise<number> =>
        invoke<number>('redis_publish', { id, channel, message }),
    redisSubscribe: (id: string, channel: string): Promise<void> =>
        invoke<void>('redis_subscribe', { id, channel }),
    redisPSubscribe: (id: string, pattern: string): Promise<void> =>
        invoke<void>('redis_psubscribe', { id, pattern }),
    redisUnsubscribe: (id: string, channel: string, isPattern?: boolean): Promise<void> =>
        invoke<void>('redis_unsubscribe', { id, channel, isPattern }),
    redisSubscriptions: (id: string): Promise<string[]> =>
        invoke<string[]>('redis_subscriptions', { id }).then((r) => r || []),
    redisKeyspaceNotify: (id: string, db: number, event: string, confirmConfigSet = false): Promise<void> =>
        invoke<void>('redis_keyspace_notify', { id, db, event, confirmConfigSet }),
    redisQueueEnqueue: (id: string, queue: string, payload: string, mode: string): Promise<string> =>
        invoke<string>('redis_queue_enqueue', { id, queue, payload, mode }),
    redisQueueDequeue: (id: string, queue: string, mode: string, timeout: number): Promise<RedisQueueItem | null> =>
        invoke<RedisQueueItem | null>('redis_queue_dequeue', { id, queue, mode, timeout }),
    redisQueueLength: (id: string, queue: string, mode: string): Promise<number> =>
        invoke<number>('redis_queue_length', { id, queue, mode }),
    redisSlowLog: (id: string, count: number): Promise<RedisSlowLogEntry[]> =>
        invoke<RedisSlowLogEntry[]>('redis_slow_log', { id, count }).then((r) => r || []),
    redisInfo: (id: string, section: string): Promise<string> =>
        invoke<string>('redis_info', { id, section }),
    redisMonitor: (id: string): Promise<RedisMonitorInfo | null> =>
        invoke<RedisMonitorInfo | null>('redis_monitor', { id }),
}
