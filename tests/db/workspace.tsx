import { emit } from '@tauri-apps/api/event'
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
const keys = [
    ['cache:catalog', 'string'], ['cache:region', 'hash'], ['cache:featured', 'list'], ['cache:pricing', 'hash'],
    ['orders:pending', 'list'], ['orders:events', 'stream'], ['orders:completed', 'set'], ['users:online', 'set'],
    ['users:profiles', 'hash'], ['users:activity', 'zset'], ['cart:items', 'hash'], ['config', 'string'],
    ['inventory', 'hash'], ['leaderboard', 'zset'], ['notifications', 'stream'], ['recent', 'list'],
].map(([key, type], i) => ({key, type, ttl: i % 3 ? -1 : 1260}))
let subscriptions = config.has('sample') ? ['factory/+/metrics', 'devices/door/state', 'alerts/#'].map((topic, qos) => ({topic, qos})) : []
Object.assign(window, { fixture, emit })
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
        case 'redis_keys': {
            if (!config.has('sample')) return {keys:[],cursor:'0'}
            const matches = keys.filter(k => k.key.includes(args.pattern.replaceAll('*', '')))
            return {keys:args.cursor === '0' ? matches.slice(0, 13) : matches.slice(13), cursor:matches.length > 13 && args.cursor === '0' ? '1' : '0'}
        }
        case 'redis_get': return {...keys.find(k=>k.key === args.key), value: JSON.stringify({region:'cn-east', enabled:true, currency:'CNY', items:[{id:1001, stock:240}, {id:1002, stock:72}]}, null, 2)}
        case 'redis_monitor': return {version:'7.2.5', memoryUsed:'8.56M', connectedClients:12, uptimeDays:0, hits:16240, misses:1760, timeouts:0, totalConns:16, idleConns:4, staleConns:0, mode:'single', breaker:'closed', serialization:'json'}
        case 'sftp_list_dir': {
            const path = args.dir
            const files = ['assets/', 'config/', 'logs/', 'releases/', 'current/', 'app.config.json', 'backup.tar.gz',
                'deploy.sh', 'index.html', 'logo.svg', 'nginx.conf', 'README.md', 'report-2026-12-20-production-summary.csv', '.env']
            const items = path === '/srv/web/app' ? files.map((entry, i) => {
                const isDir = entry.endsWith('/')
                const name = entry.replace(/\/$/, '')
                return {name, path:path+'/'+name, isDir, isLink:name==='current', mode:isDir?'drwxr-xr-x':'-rw-r--r--',
                    size:i === 6 ? 42278530 : 3100*i, modTime:1797724020-i*40860}
            }) : []
            return {path, items}
        }
        case 'sftp_choose_local_files': return ['report.txt']
        case 'sftp_choose_local_folder': return 'dist'
        case 'sftp_estimate_upload': return {isInsufficient:false}
        case 'sftp_read_remote_file': return 'Hello'
        case 'sftp_list_transfers': return config.has('sample') ? ['done','running','error'].map((status,i) => ({
            id:String(i), sessionId:'demo', kind:i===1?'upload':'download', name:['deploy.sh','build-2026-12.tar.gz','backup.tar.gz'][i],
            size:i===1? 104857600 : 31000, transferred:[31000, 65011712, 0][i], status, error:i===2?'Permission denied':'',
        })) : []
        case 'mqtt_subscriptions': return subscriptions
        case 'mqtt_subscribe': subscriptions = [...subscriptions, {topic:args.topic, qos:args.qos}]; return
        case 'mqtt_unsubscribe': subscriptions = subscriptions.filter(s=>s.topic !== args.topic); return
        default: return []
    }
}, { shouldMockEvents:true })

async function mount() {
    document.documentElement.dataset.theme = config.get('theme') || 'light'
    await i18n.changeLanguage(config.get('lang') || 'zh-CN')
    if (kind === 'sftp') {
        const {default: FilePanel} = await import('../../src/pages/ssh/file/FilePanel')
        const {ToastContainer} = await import('../../src/components/ui/Toast')
        createRoot(document.querySelector('#root')!).render(
            <><FilePanel sessionId="demo" homeDir="/srv/web/app" nativeDrop={false} onPathChange={() => {}} /><ToastContainer /></>
        )
        return
    }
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
    if (kind === 'redis') Object.assign(session, {title:'Cache', port:6379, dbSize:keys.length, mode:'single', breaker:'closed'})
    if (kind === 'mqtt') Object.assign(session, {title:'Gateway', host:'broker.example.com', port:1883, clientId:'desktop-01'})
    Object.assign(fixture, { session })
    fixture.render = () => root.render(<Client session={session} onDbChange={() => {}} active={fixture.active} onClose={() => {}} />)
    fixture.render()
}
mount()
