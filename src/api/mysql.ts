import { invoke } from '@tauri-apps/api/core'
import type { MysqlQueryResult, ServerConfig } from '../types'

const mysqlConnect = (serverId: string): Promise<boolean> =>
    invoke<any>('mysql_connect', { serverId }).then((r) => !!r)

const mysqlClose = (serverId: string): Promise<void> =>
    invoke<void>('mysql_close', { serverId })

const mysqlExportToFile = (
    serverId: string,
    dbName: string,
    mode: string,
    source: string,
    table: string,
    sqlText: string,
    limit: number
): Promise<string> =>
    invoke<string>('mysql_export_to_file', {
        serverId,
        dbName,
        mode,
        source,
        table,
        sqlText,
        limit,
    })

const mysqlImportFromFile = (
    serverId: string,
    dbName: string,
    mode: string,
    table: string
): Promise<string> =>
    invoke<string>('mysql_import_from_file', { serverId, dbName, mode, table })

export const mysqlApi = {
    mysqlConnect,
    mysqlClose,
    mysqlDatabases: (serverId: string): Promise<string[]> =>
        invoke<string[]>('mysql_databases', { serverId }).then((r) => r || []),
    mysqlTables: (serverId: string, dbName: string): Promise<string[]> =>
        invoke<string[]>('mysql_tables', { serverId, dbName }).then((r) => r || []),
    mysqlSelect: (
        serverId: string,
        dbName: string,
        table: string,
        limit: number,
        offset: number
    ): Promise<MysqlQueryResult> =>
        invoke<MysqlQueryResult>('mysql_select', { serverId, dbName, table, limit, offset }),
    mysqlCount: (serverId: string, dbName: string, table: string): Promise<number> =>
        invoke<number>('mysql_count', { serverId, dbName, table }),
    mysqlDescribe: (serverId: string, dbName: string, table: string): Promise<Array<Record<string, any>>> =>
        invoke<Array<Record<string, any>>>('mysql_describe', { serverId, dbName, table }),
    mysqlRun: (serverId: string, dbName: string, sqlText: string): Promise<MysqlQueryResult> =>
        invoke<MysqlQueryResult>('mysql_run', { serverId, dbName, sqlText }),
    mysqlInsert: (
        serverId: string,
        dbName: string,
        table: string,
        columns: string[],
        values: any[]
    ): Promise<number> =>
        invoke<number>('mysql_insert', { serverId, dbName, table, columns, values }),
    mysqlUpdate: (
        serverId: string,
        dbName: string,
        table: string,
        setCols: string[],
        setVals: any[],
        whereCols: string[],
        whereVals: any[]
    ): Promise<number> =>
        invoke<number>('mysql_update', {
            serverId,
            dbName,
            table,
            setCols,
            setVals,
            whereCols,
            whereVals,
        }),
    mysqlDelete: (
        serverId: string,
        dbName: string,
        table: string,
        whereCols: string[],
        whereVals: any[]
    ): Promise<number> =>
        invoke<number>('mysql_delete', { serverId, dbName, table, whereCols, whereVals }),
    mysqlExport: (
        serverId: string,
        dbName: string,
        mode: string,
        source: string,
        table: string,
        sqlText: string,
        limit: number
    ): Promise<string> =>
        invoke<string>('mysql_export', {
            serverId,
            dbName,
            mode,
            source,
            table,
            sqlText,
            limit,
        }),
    mysqlExportToFile,
    mysqlImport: (
        serverId: string,
        dbName: string,
        mode: string,
        table: string,
        content: string
    ): Promise<string> =>
        invoke<string>('mysql_import', { serverId, dbName, mode, table, content }),
    mysqlImportFromFile,
    mysqlConnectEx: mysqlConnect,
    mysqlTestConnection: (cfg: ServerConfig): Promise<{ connected: boolean; pingMs: number }> =>
        invoke<{ connected: boolean; pingMs: number }>('mysql_test_connection', { cfg }).then(
            (r) => r || { connected: true, pingMs: 0 }
        ),
    mysqlCloseEx: mysqlClose,
    mysqlCreateDatabase: (serverId: string, name: string, charset: string): Promise<void> =>
        invoke<void>('mysql_create_database', { serverId, name, charset }),
    mysqlDropDatabase: (serverId: string, name: string, confirmed = false): Promise<void> =>
        invoke<void>('mysql_drop_database', { serverId, name, confirmed }),
    mysqlCreateTable: (serverId: string, dbName: string, table: string, defs: string): Promise<void> =>
        invoke<void>('mysql_create_table', { serverId, dbName, table, defs }),
    mysqlDropTable: (serverId: string, dbName: string, table: string, confirmed = false): Promise<void> =>
        invoke<void>('mysql_drop_table', { serverId, dbName, table, confirmed }),
    mysqlTruncateTable: (serverId: string, dbName: string, table: string, confirmed = false): Promise<void> =>
        invoke<void>('mysql_truncate_table', { serverId, dbName, table, confirmed }),
    mysqlTableStatus: (serverId: string, dbName: string): Promise<Array<Record<string, any>>> =>
        invoke<Array<Record<string, any>>>('mysql_table_status', { serverId, dbName }).then(
            (r) => r || []
        ),
    mysqlIndexes: (serverId: string, dbName: string, table: string): Promise<Array<Record<string, any>>> =>
        invoke<Array<Record<string, any>>>('mysql_indexes', { serverId, dbName, table }).then(
            (r) => r || []
        ),
    mysqlCreateIndex: (
        serverId: string,
        dbName: string,
        table: string,
        name: string,
        colsCsv: string,
        unique: boolean
    ): Promise<void> =>
        invoke<void>('mysql_create_index', { serverId, dbName, table, name, colsCsv, unique }),
    mysqlDropIndex: (serverId: string, dbName: string, table: string, name: string): Promise<void> =>
        invoke<void>('mysql_drop_index', { serverId, dbName, table, name }),
    mysqlUsers: (serverId: string): Promise<Array<Record<string, any>>> =>
        invoke<Array<Record<string, any>>>('mysql_users', { serverId }).then((r) => r || []),
    mysqlGrants: (serverId: string, user: string, host: string): Promise<string> =>
        invoke<string | string[]>('mysql_grants', { serverId, user, host }).then((r) =>
            Array.isArray(r) ? r.join('\n') : (r || '')
        ),
    mysqlCreateUser: (
        serverId: string,
        user: string,
        host: string,
        password: string,
        authPlugin: string,
        lock: boolean
    ): Promise<void> =>
        invoke<void>('mysql_create_user', { serverId, user, host, password, authPlugin, lock }),
    mysqlDropUser: (serverId: string, user: string, host: string, confirmed = false): Promise<void> =>
        invoke<void>('mysql_drop_user', { serverId, user, host, confirmed }),
    mysqlChangeUserPassword: (
        serverId: string,
        user: string,
        host: string,
        newPassword: string
    ): Promise<void> =>
        invoke<void>('mysql_change_user_password', { serverId, user, host, newPassword }),
    mysqlToggleUserLock: (
        serverId: string,
        user: string,
        host: string,
        lock: boolean
    ): Promise<void> =>
        invoke<void>('mysql_toggle_user_lock', { serverId, user, host, lock }),
    mysqlGrantPrivileges: (
        serverId: string,
        user: string,
        host: string,
        dbName: string,
        table: string,
        privs: string[],
        withGrantOption: boolean,
        confirmed = false
    ): Promise<void> =>
        invoke<void>('mysql_grant_privileges', {
            serverId,
            user,
            host,
            dbName,
            table,
            privs,
            withGrantOption,
            confirmed,
        }),
    mysqlRevokePrivileges: (
        serverId: string,
        user: string,
        host: string,
        dbName: string,
        table: string,
        privs: string[]
    ): Promise<void> =>
        invoke<void>('mysql_revoke_privileges', { serverId, user, host, dbName, table, privs }),
    mysqlRevokeAllPrivileges: (
        serverId: string,
        user: string,
        host: string,
        confirmed = false
    ): Promise<void> =>
        invoke<void>('mysql_revoke_all_privileges', { serverId, user, host, confirmed }),
    mysqlStatus: (serverId: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mysql_status', { serverId }).then((r) => r || {}),
    mysqlVariables: (serverId: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mysql_variables', { serverId }).then((r) => r || {}),
    mysqlProcessList: (serverId: string): Promise<Array<Record<string, any>>> =>
        invoke<Array<Record<string, any>>>('mysql_process_list', { serverId }).then((r) => r || []),
    mysqlSlowLog: (serverId: string, limit: number): Promise<Array<Record<string, any>>> =>
        invoke<Array<Record<string, any>>>('mysql_slow_log', { serverId, limit }).then(
            (r) => r || []
        ),
    mysqlSchema: (serverId: string, dbName: string): Promise<Record<string, any>> =>
        invoke<Record<string, any>>('mysql_schema', { serverId, dbName }).then((r) => r || {}),
    mysqlExportJSON: (
        serverId: string,
        dbName: string,
        source: string,
        table: string,
        sqlText: string,
        limit: number
    ): Promise<string> =>
        invoke<string>('mysql_export_json', { serverId, dbName, source, table, sqlText, limit }),
    mysqlImportJSON: (
        serverId: string,
        dbName: string,
        table: string,
        content: string
    ): Promise<string> =>
        invoke<string>('mysql_import_json', { serverId, dbName, table, content }),
    mysqlExportToFileEx: mysqlExportToFile,
    mysqlImportFromFileEx: mysqlImportFromFile,
    mysqlQueryCSV: (
        serverId: string,
        dbName: string,
        sqlText: string,
        limit: number
    ): Promise<string> =>
        invoke<string>('mysql_query_csv', { serverId, dbName, sqlText, limit }),
    mysqlBackup: (serverId: string, dbName: string): Promise<string> =>
        invoke<string>('mysql_backup', { serverId, dbName }),
    mysqlBackupToFile: (serverId: string, dbName: string): Promise<string> =>
        invoke<string>('mysql_backup_to_file', { serverId, dbName }),
}
