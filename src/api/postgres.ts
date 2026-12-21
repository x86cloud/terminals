import { invoke } from '@tauri-apps/api/core'
import type { ServerConfig } from '../types'

export const postgresApi = {
    postgresTestConnection: (cfg: ServerConfig): Promise<{ connected: boolean; pingMs: number }> =>
        invoke<{ connected: boolean; pingMs: number }>('postgres_test_connection', { cfg }).then(
            (r) => r || { connected: true, pingMs: 0 }
        ),
    postgresConnect: (serverId: string): Promise<boolean> =>
        invoke<boolean>('postgres_connect', { serverId }),
    postgresClose: (serverId: string): Promise<void> =>
        invoke<void>('postgres_close', { serverId }),
    postgresDatabases: (serverId: string): Promise<any[]> =>
        invoke<any[]>('postgres_databases', { serverId }).then((r) => r || []),
    postgresSchemas: (serverId: string, dbName: string): Promise<any[]> =>
        invoke<any[]>('postgres_schemas', { serverId, dbName }).then((r) => r || []),
    postgresTables: (serverId: string, dbName: string, schema: string): Promise<any[]> =>
        invoke<any[]>('postgres_tables', { serverId, dbName, schema }).then((r) => r || []),
    postgresSequences: (serverId: string, dbName: string, schema: string): Promise<any[]> =>
        invoke<any[]>('postgres_sequences', { serverId, dbName, schema }).then((r) => r || []),
    postgresFunctions: (serverId: string, dbName: string, schema: string): Promise<any[]> =>
        invoke<any[]>('postgres_functions', { serverId, dbName, schema }).then((r) => r || []),
    postgresDescribe: (serverId: string, dbName: string, schema: string, table: string): Promise<any> =>
        invoke<any>('postgres_describe', { serverId, dbName, schema, table }),
    postgresTableDDL: (serverId: string, dbName: string, schema: string, table: string): Promise<string> =>
        invoke<string>('postgres_table_ddl', { serverId, dbName, schema, table }),
    postgresSelect: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        limit: number,
        offset: number,
        sortCol: string,
        sortOrder: string,
        whereClause: string
    ): Promise<any> =>
        invoke<any>('postgres_select', {
            serverId,
            dbName,
            schema,
            table,
            limit,
            offset,
            sortCol,
            sortOrder,
            whereClause,
        }),
    postgresCount: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        whereClause: string
    ): Promise<number> =>
        invoke<number>('postgres_count', { serverId, dbName, schema, table, whereClause }),
    postgresInsert: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        columns: string[],
        values: any[]
    ): Promise<number> =>
        invoke<number>('postgres_insert', { serverId, dbName, schema, table, columns, values }),
    postgresUpdate: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        setCols: string[],
        setVals: any[],
        whereCols: string[],
        whereVals: any[]
    ): Promise<number> =>
        invoke<number>('postgres_update', {
            serverId,
            dbName,
            schema,
            table,
            setCols,
            setVals,
            whereCols,
            whereVals,
        }),
    postgresDelete: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        whereCols: string[],
        whereVals: any[]
    ): Promise<number> =>
        invoke<number>('postgres_delete', { serverId, dbName, schema, table, whereCols, whereVals }),
    postgresRun: (serverId: string, dbName: string, sqlText: string): Promise<any> =>
        invoke<any>('postgres_run', { serverId, dbName, sqlText }),
    postgresExplain: (
        serverId: string,
        dbName: string,
        sqlText: string,
        analyze: boolean,
        buffers: boolean,
        verbose: boolean
    ): Promise<string> =>
        invoke<string>('postgres_explain', {
            serverId,
            dbName,
            sqlText,
            analyze,
            buffers,
            verbose,
        }),
    postgresSessions: (serverId: string, dbName: string): Promise<any[]> =>
        invoke<any[]>('postgres_sessions', { serverId, dbName }).then((r) => r || []),
    postgresKillSession: (
        serverId: string,
        dbName: string,
        pid: number,
        terminate: boolean
    ): Promise<boolean> =>
        invoke<boolean>('postgres_kill_session', { serverId, dbName, pid, terminate }),
    postgresStatus: (serverId: string, dbName: string, light = false): Promise<any> =>
        invoke<any>('postgres_status', { serverId, dbName, light }),
    postgresRoles: (serverId: string): Promise<any[]> =>
        invoke<any[]>('postgres_roles', { serverId }).then((r) => r || []),
    postgresCreateRole: (
        serverId: string,
        roleName: string,
        password: string,
        superUser: boolean,
        canLogin: boolean,
        createDb: boolean,
        createRole: boolean,
        connLimit: number
    ): Promise<void> =>
        invoke<void>('postgres_create_role', {
            serverId,
            roleName,
            password,
            superUser,
            canLogin,
            createDb,
            createRole,
            connLimit,
        }),
    postgresUpdateRolePassword: (
        serverId: string,
        roleName: string,
        newPassword: string
    ): Promise<void> =>
        invoke<void>('postgres_update_role_password', { serverId, roleName, newPassword }),
    postgresDropRole: (serverId: string, roleName: string): Promise<void> =>
        invoke<void>('postgres_drop_role', { serverId, roleName }),
    postgresGrantPrivileges: (
        serverId: string,
        dbName: string,
        roleName: string,
        schema: string,
        table: string,
        privileges: string,
        isGrant: boolean
    ): Promise<void> =>
        invoke<void>('postgres_grant_privileges', {
            serverId,
            dbName,
            roleName,
            schema,
            table,
            privileges,
            isGrant,
        }),
    postgresCreateDatabase: (
        serverId: string,
        name: string,
        owner: string,
        encoding: string,
        template: string
    ): Promise<void> =>
        invoke<void>('postgres_create_database', { serverId, name, owner, encoding, template }),
    postgresDropDatabase: (serverId: string, name: string): Promise<void> =>
        invoke<void>('postgres_drop_database', { serverId, name }),
    postgresCreateSchema: (
        serverId: string,
        dbName: string,
        schema: string,
        owner: string
    ): Promise<void> =>
        invoke<void>('postgres_create_schema', { serverId, dbName, schema, owner }),
    postgresDropSchema: (
        serverId: string,
        dbName: string,
        schema: string,
        cascade: boolean
    ): Promise<void> =>
        invoke<void>('postgres_drop_schema', { serverId, dbName, schema, cascade }),
    postgresCreateTable: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        defs: string
    ): Promise<void> =>
        invoke<void>('postgres_create_table', { serverId, dbName, schema, table, defs }),
    postgresDropTable: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        cascade: boolean
    ): Promise<void> =>
        invoke<void>('postgres_drop_table', { serverId, dbName, schema, table, cascade }),
    postgresTruncateTable: (
        serverId: string,
        dbName: string,
        schema: string,
        table: string,
        restartIdentity: boolean,
        cascade: boolean
    ): Promise<void> =>
        invoke<void>('postgres_truncate_table', {
            serverId,
            dbName,
            schema,
            table,
            restartIdentity,
            cascade,
        }),
    postgresExport: (
        serverId: string,
        dbName: string,
        schema: string,
        mode: string,
        source: string,
        table: string,
        sqlText: string,
        limit: number
    ): Promise<string> =>
        invoke<string>('postgres_export', {
            serverId,
            dbName,
            schema,
            mode,
            source,
            table,
            sqlText,
            limit,
        }),
    postgresExportToFile: (
        serverId: string,
        dbName: string,
        schema: string,
        mode: string,
        source: string,
        table: string,
        sqlText: string,
        limit: number
    ): Promise<string> =>
        invoke<string>('postgres_export_to_file', {
            serverId,
            dbName,
            schema,
            mode,
            source,
            table,
            sqlText,
            limit,
        }),
    postgresImport: (
        serverId: string,
        dbName: string,
        schema: string,
        mode: string,
        table: string,
        content: string
    ): Promise<string> =>
        invoke<string>('postgres_import', { serverId, dbName, schema, mode, table, content }),
    postgresImportFromFile: (
        serverId: string,
        dbName: string,
        schema: string,
        mode: string,
        table: string
    ): Promise<string> =>
        invoke<string>('postgres_import_from_file', { serverId, dbName, schema, mode, table }),
}
