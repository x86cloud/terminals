/**
 * Escape single quotes inside SQL string literals.
 */
export function escapeSqlString(val: string): string {
    return val.replace(/'/g, "''")
}

/**
 * Format a column default value as a SQL DEFAULT literal or expression.
 */
export function formatDefaultSqlLiteral(defaultVal: string): string {
    const dv = defaultVal.trim()
    const dvUpper = dv.toUpperCase()
    if (
        dvUpper === 'NULL' ||
        dvUpper === 'TRUE' ||
        dvUpper === 'FALSE' ||
        dvUpper.includes('()') ||
        dvUpper.startsWith('CURRENT_') ||
        /^-?\d+(\.\d+)?$/.test(dv)
    ) {
        return dv
    }
    return `'${escapeSqlString(dv)}'`
}
