import { createRoot } from 'react-dom/client'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import '../../src/styles/global.css'
import i18n from '../../src/i18n'

const config = new URLSearchParams(location.search)
const kind = config.get('db') || 'sqlite'
const calls: { cmd: string; args: any }[] = []
const tables = [{name:'orders',type:'table'}, {name:'products',type:'table'}, {name:'order_summary',type:'view'}]
const names = ['shop','archive','private']
const fixture = { render: () => {}, calls, count: 365, textOnly: false, failure: '', insert: 0, active: true }
Object.assign(window, { fixture })
mockWindows('main')
mockIPC((cmd, args: any) => {
    calls.push({ cmd, args })
    const rows = () => Array.from({length:fixture.count}, (_, i) => ({
        day: new Date(2025,0,i+1,12).toISOString().slice(0,10), orders: Math.round(120 + Math.sin(i/6)*17 + (i%7)*4 + i*.23),
        revenue: i % 31 === 0 ? null : String(1800 + i * 19)
    }))
    switch (cmd) {
        case 'sqlite_info': return {path:'shop.db',size:456700}
        case 'sqlite_tables': return tables
        case 'mysql_select':
        case 'postgres_select':
        case 'sqlite_select': return {rows: rows().slice(0,100), columns:['day','orders','revenue']}
        case 'mysql_count':
        case 'postgres_count':
        case 'sqlite_count': return 365
        case 'sqlite_describe': return [{name:'day', type:'TEXT', pk:1}]
        case 'sqlite_run':
            if (args.sqlText.startsWith('INSERT')) {
                if (++fixture.insert === 3) throw Error('constraint failed')
                return {affected:1}
            }
            if (fixture.failure) throw Error(fixture.failure)
            if (fixture.textOnly) return {rows:[{name:'orders'}],columns:['name']}
            return {rows: rows(), columns:['day','orders','revenue']}
        case 'postgres_describe': return { columns: [], indexes: [], constraints: [] }
        case 'mysql_insert':
        case 'postgres_insert':
            if (++fixture.insert === 1) throw Error('connection lost')
            return 1
        case 'postgres_databases': return names.map(name => ({name}))
        case 'mysql_databases': return names
        case 'postgres_schemas': return [{ name:'public' }]
        case 'mysql_table_status': return tables.map(row => ({Name:row.name}))
        case 'postgres_status': return {activeConnections: 5, transactions: calls.length*18, cacheHitRatio:'98.1', databaseSize:'32 MB', maxConnections:100, uptime:'04:18:15'}
        case 'postgres_sessions': return Array.from({length:8}, (_, i) => ({
            pid: 1420 + i, user: i % 2 ? 'reporting' : 'shop', state: i < 5 ? 'active' : 'idle',
            query: i % 2 ? 'SELECT day, SUM(amount) FROM orders GROUP BY day' : 'SELECT * FROM products LIMIT 50',
            durationSec: i, clientAddr:'localhost', clientPort:5100 + i,
        }))
        case 'mysql_status': return {Questions:1200, Threads_connected:8, Threads_running:2, Slow_queries:6, Uptime:3200}
        case 'mysql_variables': return {version:'8.0',max_connections:100}
        case 'mysql_slow_log': throw Error('access denied')
        case 'db_search_objects':
            if (args.database === 'private') throw Error('permission denied')
            return [{ name:'orders',schema:'public',view:false }]
        case 'redis_keys': return {keys:[],cursor:'0'}
        default: return []
    }
}, { shouldMockEvents:true })

async function mount() {
    document.documentElement.dataset.theme = config.get('theme') || 'light'
    await i18n.changeLanguage(config.get('lang') || 'zh-CN')
    const modules = import.meta.glob('../../src/pages/*/*Client.tsx')
    const path = Object.keys(modules).find(file => file.includes('/' + kind + '/') && file.toLowerCase().endsWith(kind + 'client.tsx'))
    const Client = (await modules[path!]() as any).default
    const { sample } = await import('../../src/components/db/hooks/useDbMonitor')
    const { numeric } = await import('../../src/components/db/SqlEditor/ResultView')
    const next = (history: ReturnType<typeof sample>, count: number, time: number) =>
        sample(history, { connections: 5, count, hit: null }, time, 5, false)
    const history = next(next([], 1200, 0), 1350, 5000)
    if (history[0].rate !== null || history[1].rate !== 30 || next(history, 1350, 10000)[2].rate !== 0 ||
        next(history, 5, 10000)[2].rate !== null || !next(history, 1500, 35000)[2].gap ||
        numeric(null) !== null || numeric('') !== null || numeric('1.25') !== 1.25) throw Error('Metric regression')
    const root = createRoot(document.querySelector('#root')!)
    const session = {id:'demo',serverId:'demo',database:'shop',title:'shop',connected:true,db:0,path:'shop.db',host:'localhost',port:5432}
    Object.assign(fixture, { session })
    fixture.render = () => root.render(<Client session={session} active={fixture.active} onClose={() => {}} />)
    fixture.render()
}
mount()
