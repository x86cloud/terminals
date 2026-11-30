import { invoke } from '@tauri-apps/api/core'
import type {
    MongoBulkOp,
    MongoCloneCollReq,
    MongoCollectionInfo,
    MongoCollectionStats,
    MongoCreateCollOptions,
    MongoCreateUserReq,
    MongoDatabaseInfo,
    MongoFieldInfo,
    MongoFindResult,
    MongoHealthInfo,
    MongoIndexInfo,
    MongoQuerySpec,
    MongoServerStatus,
    MongoTxOp,
    MongoURIInfo,
    MongoUpdateUserReq,
    MongoUserInfo,
    MongoValidationResult,
    MongoValidatorInfo,
    ServerConfig,
} from '../types'

export const mongoApi = {
    mongoConnect: (id: string): Promise<boolean> => invoke<boolean>('mongo_connect', { id }),
    mongoClose: (id: string): Promise<void> => invoke<void>('mongo_close', { id }),
    mongoParseURI: (uri: string): Promise<MongoURIInfo> =>
        invoke<MongoURIInfo>('mongo_parse_uri', { uri }),
    mongoTestConnection: (cfg: ServerConfig): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_test_connection', { cfg }).then((r) => r || {}),
    mongoHealthCheck: (id: string): Promise<MongoHealthInfo | null> =>
        invoke<MongoHealthInfo | null>('mongo_health_check', { id }),
    mongoServerStatus: (id: string): Promise<MongoServerStatus | null> =>
        invoke<MongoServerStatus | null>('mongo_server_status', { id }),
    mongoClientStats: (id: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_client_stats', { id }).then((r) => r || {}),
    mongoCurrentOps: (id: string): Promise<string[]> =>
        invoke<string[]>('mongo_current_ops', { id }).then((r) => r || []),
    mongoDatabases: (id: string): Promise<MongoDatabaseInfo[]> =>
        invoke<MongoDatabaseInfo[]>('mongo_databases', { id }).then((r) => r || []),
    mongoCollections: (id: string, dbName: string): Promise<MongoCollectionInfo[]> =>
        invoke<MongoCollectionInfo[]>('mongo_collections', { id, dbName }).then((r) => r || []),
    mongoCreateDatabase: (id: string, dbName: string, firstCollection: string): Promise<void> =>
        invoke<void>('mongo_create_database', { id, dbName, firstCollection }),
    mongoDropDatabase: (id: string, dbName: string): Promise<void> =>
        invoke<void>('mongo_drop_database', { id, dbName }),
    mongoCreateCollection: (id: string, dbName: string, coll: string): Promise<void> =>
        invoke<void>('mongo_create_collection', { id, dbName, coll }),
    mongoDropCollection: (id: string, dbName: string, coll: string): Promise<void> =>
        invoke<void>('mongo_drop_collection', { id, dbName, coll }),
    mongoRenameCollection: (
        id: string,
        dbName: string,
        coll: string,
        newName: string
    ): Promise<void> => invoke<void>('mongo_rename_collection', { id, dbName, coll, newName }),
    mongoCollectionStats: (
        id: string,
        dbName: string,
        coll: string
    ): Promise<MongoCollectionStats | null> =>
        invoke<MongoCollectionStats | null>('mongo_collection_stats', { id, dbName, coll }),
    mongoInferSchema: (
        id: string,
        dbName: string,
        coll: string,
        sampleSize: number
    ): Promise<MongoFieldInfo[]> =>
        invoke<MongoFieldInfo[]>('mongo_infer_schema', { id, dbName, coll, sampleSize }).then(
            (r) => r || []
        ),
    mongoGetValidator: (id: string, dbName: string, coll: string): Promise<MongoValidatorInfo> =>
        invoke<MongoValidatorInfo>('mongo_get_validator', { id, dbName, coll }),
    mongoSetValidator: (
        id: string,
        dbName: string,
        coll: string,
        validatorJson: string,
        level: string,
        action: string
    ): Promise<void> =>
        invoke<void>('mongo_set_validator', { id, dbName, coll, validatorJson, level, action }),
    mongoValidateDocument: (
        id: string,
        dbName: string,
        coll: string,
        docJson: string
    ): Promise<MongoValidationResult | null> =>
        invoke<MongoValidationResult | null>('mongo_validate_document', {
            id,
            dbName,
            coll,
            docJson,
        }),
    mongoFind: (id: string, spec: MongoQuerySpec): Promise<MongoFindResult> =>
        invoke<MongoFindResult>('mongo_find', { id, spec }),
    mongoCountDocuments: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string
    ): Promise<number> => invoke<number>('mongo_count_documents', { id, dbName, coll, filterJson }),
    mongoDistinct: (
        id: string,
        dbName: string,
        coll: string,
        field: string,
        filterJson: string
    ): Promise<string[]> =>
        invoke<string[]>('mongo_distinct', { id, dbName, coll, field, filterJson }).then(
            (r) => r || []
        ),
    mongoExplain: (id: string, spec: MongoQuerySpec, verbosity: string): Promise<string> =>
        invoke<string>('mongo_explain', { id, spec, verbosity }),
    mongoInsertOne: (id: string, dbName: string, coll: string, docJson: string): Promise<string> =>
        invoke<string>('mongo_insert_one', { id, dbName, coll, docJson }),
    mongoInsertMany: (
        id: string,
        dbName: string,
        coll: string,
        docsJson: string,
        ordered: boolean
    ): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_insert_many', {
            id,
            dbName,
            coll,
            docsJson,
            ordered,
        }).then((r) => r || {}),
    mongoUpdateOne: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string,
        updateJson: string,
        upsert: boolean
    ): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_update_one', {
            id,
            dbName,
            coll,
            filterJson,
            updateJson,
            upsert,
        }).then((r) => r || {}),
    mongoUpdateMany: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string,
        updateJson: string,
        upsert: boolean
    ): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_update_many', {
            id,
            dbName,
            coll,
            filterJson,
            updateJson,
            upsert,
        }).then((r) => r || {}),
    mongoReplaceOne: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string,
        docJson: string,
        upsert: boolean
    ): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_replace_one', {
            id,
            dbName,
            coll,
            filterJson,
            docJson,
            upsert,
        }).then((r) => r || {}),
    mongoDeleteOne: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string
    ): Promise<number> => invoke<number>('mongo_delete_one', { id, dbName, coll, filterJson }),
    mongoDeleteMany: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string
    ): Promise<number> => invoke<number>('mongo_delete_many', { id, dbName, coll, filterJson }),
    mongoFindOneAndUpdate: (
        id: string,
        dbName: string,
        coll: string,
        filterJson: string,
        updateJson: string,
        returnNew: boolean
    ): Promise<string> =>
        invoke<string>('mongo_find_one_and_update', {
            id,
            dbName,
            coll,
            filterJson,
            updateJson,
            returnNew,
        }),
    mongoBulkWrite: (
        id: string,
        dbName: string,
        coll: string,
        ops: MongoBulkOp[],
        ordered: boolean
    ): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_bulk_write', { id, dbName, coll, ops, ordered }).then(
            (r) => r || {}
        ),
    mongoAggregate: (
        id: string,
        dbName: string,
        coll: string,
        pipelineJson: string,
        allowDiskUse: boolean,
        maxTimeMs: number
    ): Promise<MongoFindResult> =>
        invoke<MongoFindResult>('mongo_aggregate', {
            id,
            dbName,
            coll,
            pipelineJson,
            allowDiskUse,
            maxTimeMs,
        }),
    mongoAggregateExplain: (
        id: string,
        dbName: string,
        coll: string,
        pipelineJson: string
    ): Promise<string> =>
        invoke<string>('mongo_aggregate_explain', { id, dbName, coll, pipelineJson }),
    mongoRunCommand: (id: string, dbName: string, commandJson: string): Promise<string> =>
        invoke<string>('mongo_run_command', { id, dbName, commandJson }),
    mongoIndexes: (id: string, dbName: string, coll: string): Promise<MongoIndexInfo[]> =>
        invoke<MongoIndexInfo[]>('mongo_indexes', { id, dbName, coll }).then((r) => r || []),
    mongoCreateIndex: (
        id: string,
        dbName: string,
        coll: string,
        keysJson: string,
        name: string,
        unique: boolean,
        sparse: boolean,
        expireAfterSeconds: number
    ): Promise<string> =>
        invoke<string>('mongo_create_index', {
            id,
            dbName,
            coll,
            keysJson,
            name,
            unique,
            sparse,
            expireAfterSeconds,
        }),
    mongoDropIndex: (id: string, dbName: string, coll: string, name: string): Promise<void> =>
        invoke<void>('mongo_drop_index', { id, dbName, coll, name }),
    mongoIndexStats: (id: string, dbName: string, coll: string): Promise<string[]> =>
        invoke<string[]>('mongo_index_stats', { id, dbName, coll }).then((r) => r || []),
    mongoTransaction: (id: string, ops: MongoTxOp[]): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_transaction', { id, ops }).then((r) => r || {}),
    mongoWatch: (
        id: string,
        scope: string,
        dbName: string,
        coll: string,
        pipelineJson: string,
        fullDocument: string
    ): Promise<string> =>
        invoke<string>('mongo_watch', {
            id,
            scope,
            dbName,
            coll,
            pipelineJson,
            fullDocument,
        }),
    mongoUnwatch: (id: string, watchKey: string): Promise<void> =>
        invoke<void>('mongo_unwatch', { id, watchKey }),
    mongoWatchList: (id: string): Promise<string[]> =>
        invoke<string[]>('mongo_watch_list', { id }).then((r) => r || []),
    mongoUsers: (id: string, dbName: string): Promise<MongoUserInfo[]> =>
        invoke<MongoUserInfo[]>('mongo_users', { id, dbName }).then((r) => r || []),
    mongoCreateUser: (id: string, req: MongoCreateUserReq): Promise<void> =>
        invoke<void>('mongo_create_user', { id, req }),
    mongoUpdateUser: (id: string, req: MongoUpdateUserReq): Promise<void> =>
        invoke<void>('mongo_update_user', { id, req }),
    mongoDropUser: (id: string, dbName: string, username: string): Promise<void> =>
        invoke<void>('mongo_drop_user', { id, dbName, username }),
    mongoCreateCollectionAdvanced: (
        id: string,
        dbName: string,
        opt: MongoCreateCollOptions
    ): Promise<void> => invoke<void>('mongo_create_collection_advanced', { id, dbName, opt }),
    mongoCloneCollection: (id: string, req: MongoCloneCollReq): Promise<number> =>
        invoke<number>('mongo_clone_collection', { id, req }),
    mongoGetProfilingStatus: (id: string, dbName: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mongo_get_profiling_status', { id, dbName }).then(
            (r) => r || {}
        ),
    mongoSetProfilingStatus: (
        id: string,
        dbName: string,
        level: number,
        slowms: number
    ): Promise<void> =>
        invoke<void>('mongo_set_profiling_status', { id, dbName, level, slowms }),
    mongoSlowQueries: (id: string, dbName: string, limit: number): Promise<string[]> =>
        invoke<string[]>('mongo_slow_queries', { id, dbName, limit }).then((r) => r || []),
}
