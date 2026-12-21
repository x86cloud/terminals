import type { DbAdapter } from '../types'

type Row = Record<string, unknown>

// Each resolved adapter call acknowledges exactly one row. Never replay a successful insert.
export async function saveRows(adapter: DbAdapter, rows: Row[], keys: string[],
    drafts: Record<number, Row>, additions: Row[], emptyRowMessage: string) {
    const updated: number[] = []
    let inserted = 0
    try {
        for (const [index, patch] of Object.entries(drafts)) {
            await adapter.updateRows({ [index]: patch }, rows, keys)
            updated.push(Number(index))
        }
        for (const row of additions) {
            if (!Object.values(row).some(value => value !== undefined)) throw new Error(emptyRowMessage)
            await adapter.insertRows([row])
            inserted++
        }
        return { updated, inserted, error: '', unknown: false }
    } catch (e) {
        const error = String(e instanceof Error ? e.message : e) || 'Unknown error'
        const unknown = /timeout|timed out|network|connection|disconnect|socket|broken pipe|closed|EOF|transport|I\/O error|os error|超时|断开|中断|网络|连接/i.test(error)
        return { updated, inserted, error, unknown }
    }
}
