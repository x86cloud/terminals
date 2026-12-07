import { DbDialect } from '../types'
import { combineDataType, isLengthSupported } from '../dialectTypes'

export interface CreateTableColumn {
    id: string
    name: string
    baseType: string
    length: string
    nullable: boolean
    primaryKey: boolean
    autoIncrement: boolean
    defaultVal: string
    comment: string
}

let colSeq = 1
export function nextColId(): string {
    return `ct_col_${colSeq++}`
}

export function getDefaultColumns(dialect: DbDialect): CreateTableColumn[] {
    if (dialect === 'postgres') {
        return [
            {
                id: nextColId(),
                name: 'id',
                baseType: 'serial',
                length: '',
                nullable: false,
                primaryKey: true,
                autoIncrement: true,
                defaultVal: '',
                comment: '',
            },
        ]
    }
    if (dialect === 'sqlite') {
        return [
            {
                id: nextColId(),
                name: 'id',
                baseType: 'INTEGER',
                length: '',
                nullable: false,
                primaryKey: true,
                autoIncrement: true,
                defaultVal: '',
                comment: '',
            },
        ]
    }
    return [
        {
            id: nextColId(),
            name: 'id',
            baseType: 'int',
            length: '',
            nullable: false,
            primaryKey: true,
            autoIncrement: true,
            defaultVal: '',
            comment: '',
        },
    ]
}

export function createEmptyColumn(dialect: DbDialect): CreateTableColumn {
    if (dialect === 'sqlite') {
        return {
            id: nextColId(),
            name: '',
            baseType: 'TEXT',
            length: '',
            nullable: true,
            primaryKey: false,
            autoIncrement: false,
            defaultVal: '',
            comment: '',
        }
    }
    return {
        id: nextColId(),
        name: '',
        baseType: 'varchar',
        length: '255',
        nullable: true,
        primaryKey: false,
        autoIncrement: false,
        defaultVal: '',
        comment: '',
    }
}

export function quoteIdent(dialect: DbDialect, name: string): string {
    const clean = name.trim()
    if (dialect === 'mysql') {
        return `\`${clean.replace(/`/g, '``')}\``
    }
    return `"${clean.replace(/"/g, '""')}"`
}

function escapeSqlStr(val: string): string {
    return `'${val.replace(/'/g, "''")}'`
}

const RAW_DEFAULT_KEYWORDS = new Set([
    'NULL',
    'TRUE',
    'FALSE',
    'CURRENT_TIMESTAMP',
    'CURRENT_DATE',
    'CURRENT_TIME',
    'NOW()',
    'CURRENT_TIMESTAMP()',
    'UUID()',
])

function formatDefaultExpr(val: string): string {
    const trimmed = val.trim()
    if (!trimmed) return ''
    const upper = trimmed.toUpperCase()
    if (
        RAW_DEFAULT_KEYWORDS.has(upper) ||
        /^-?\d+(\.\d+)?$/.test(trimmed) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
        /\(.*\)$/.test(trimmed)
    ) {
        return trimmed
    }
    return escapeSqlStr(trimmed)
}

function resolveColumnTypeSql(dialect: DbDialect, col: CreateTableColumn, isSinglePkAutoIncSqlite: boolean): string {
    if (dialect === 'sqlite' && isSinglePkAutoIncSqlite) {
        return 'INTEGER'
    }
    if (dialect === 'postgres' && col.autoIncrement) {
        const lower = col.baseType.trim().toLowerCase()
        if (lower === 'integer' || lower === 'int' || lower === 'int4') return 'SERIAL'
        if (lower === 'bigint' || lower === 'int8') return 'BIGSERIAL'
        if (lower === 'smallint' || lower === 'int2') return 'SMALLSERIAL'
    }
    const len = isLengthSupported(dialect, col.baseType) ? col.length : ''
    return combineDataType(col.baseType, len)
}

export function buildColumnDefsSql(dialect: DbDialect, columns: CreateTableColumn[]): string {
    const validCols = columns.filter((c) => c.name.trim() && c.baseType.trim())
    if (validCols.length === 0) return ''

    const pkCols = validCols.filter((c) => c.primaryKey)
    const sqliteInlinePkColId =
        dialect === 'sqlite' && pkCols.length === 1 && pkCols[0].autoIncrement ? pkCols[0].id : null

    const lines: string[] = validCols.map((col) => {
        const isSqliteInlinePk = col.id === sqliteInlinePkColId
        const parts: string[] = [
            quoteIdent(dialect, col.name),
            resolveColumnTypeSql(dialect, col, isSqliteInlinePk),
        ]

        if (isSqliteInlinePk) {
            parts.push('PRIMARY KEY AUTOINCREMENT')
        } else {
            if (!col.nullable || col.primaryKey) {
                parts.push('NOT NULL')
            }
            if (dialect === 'mysql' && col.autoIncrement) {
                parts.push('AUTO_INCREMENT')
            }
        }

        const defVal = col.defaultVal.trim()
        if (defVal && !col.autoIncrement) {
            parts.push(`DEFAULT ${formatDefaultExpr(defVal)}`)
        }

        if (dialect === 'mysql' && col.comment.trim()) {
            parts.push(`COMMENT ${escapeSqlStr(col.comment.trim())}`)
        }

        return `  ${parts.join(' ')}`
    })

    if (pkCols.length > 0 && !sqliteInlinePkColId) {
        const pkList = pkCols.map((c) => quoteIdent(dialect, c.name)).join(', ')
        lines.push(`  PRIMARY KEY (${pkList})`)
    }

    return lines.join(',\n')
}

export function buildCreateTablePreviewSql(
    dialect: DbDialect,
    tableName: string,
    defs: string,
    schema?: string
): string {
    const tName = tableName.trim() || 'new_table'
    const body = defs.trim() ? `\n${defs}\n` : ''
    if (dialect === 'postgres') {
        const prefix = schema?.trim() ? `${quoteIdent(dialect, schema)}.` : ''
        return `CREATE TABLE ${prefix}${quoteIdent(dialect, tName)} (${body});`
    }
    if (dialect === 'sqlite') {
        return `CREATE TABLE ${quoteIdent(dialect, tName)} (${body});`
    }
    return `CREATE TABLE IF NOT EXISTS ${quoteIdent(dialect, tName)} (${body});`
}
