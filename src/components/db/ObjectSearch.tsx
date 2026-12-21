import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Search, Table2, Eye } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input, Button } from '@/components/ui'
import { DbNotice } from './Workspace'
import s from './ObjectSearch.module.less'

interface Hit { database: string; schema: string; name: string; view: boolean }
type Page = { database: string; offset: number }

export default function ObjectSearch({ engine, serverId, current, databases = [], local, loadRemote, placeholder, open, children }: {
    engine: 'postgres' | 'mysql' | 'sqlite' | 'mongo'
    serverId: string
    current: string
    databases?: string[]
    local?: { name: string; type: string }[]
    loadRemote?: (database: string, keyword: string, offset: number) => Promise<{ schema: string; name: string; view: boolean }[]>
    placeholder?: string
    open: (item: Hit) => void
    children: React.ReactNode
}) {
    const { t } = useTranslation('db')
    const [value, setValue] = useState('')
    const [all, setAll] = useState(false)
    const [busy, setBusy] = useState(false)
    const [stopped, setStopped] = useState(false)
    const [failures, setFailures] = useState<string[]>([])
    const [hits, setHits] = useState<Hit[]>([])
    const [more, setMore] = useState<Page[]>([])
    const [index, setIndex] = useState(0)
    const generation = useRef(0)
    const list = useRef<HTMLDivElement>(null)
    const keyword = value.trim()
    const scope = JSON.stringify(all ? databases : [])
    async function load(pages: Page[], token: number) {
        if (token !== generation.current) return
        setStopped(false)
        setBusy(true)
        for (const { database, offset } of pages) {
            if (token !== generation.current) return
            try {
                const rows = local ? local.filter(row => row.name.toLowerCase().includes(keyword.toLowerCase()))
                    .slice(offset, offset + 101).map(row => ({ name: row.name, schema: '', view: row.type === 'view' }))
                    : loadRemote ? await loadRemote(database, keyword, offset)
                    : await invoke<Omit<Hit, 'database'>[]>('db_search_objects', { engine, serverId, database, keyword, offset })
                if (token !== generation.current) return
                setHits(prev => [...prev, ...rows.slice(0, 100).map(row => ({ ...row, database }))])
                if (rows.length > 100) setMore(prev => [...prev, { database, offset: offset + 100 }])
            } catch {
                if (token === generation.current) setFailures(prev => [...prev, database])
            }
        }
        if (token === generation.current) setBusy(false)
    }
    useEffect(() => {
        const token = ++generation.current
        setHits([])
        setIndex(0)
        setFailures([])
        setMore([])
        setStopped(false)
        setBusy(!!keyword)
        if (!keyword) return
        const targets = Array.from(new Set([current, ...(all ? databases : [])])).filter(Boolean)
        const timer = setTimeout(() => void load(targets.map(database => ({ database, offset: 0 })), token), 220)
        return () => { clearTimeout(timer); generation.current++ }
    }, [keyword, current, scope, serverId, all, local])
    useEffect(() => {
        list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
    }, [index])
    return <>
        <div className={s.field}>
            <Input size="sm" prefix={<Search size={13}/>} allowClear value={value} placeholder={placeholder || t('workspace.search')}
                onChange={e => { setValue(e.target.value); setAll(false) }}
                onKeyDown={e => {
                    if (e.nativeEvent.isComposing) return
                    if (e.key === 'Escape') { setValue(''); setAll(false) }
                    if (e.key === 'Enter' && hits[index]) open(hits[index])
                    if (hits.length && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                        e.preventDefault()
                        setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
                    }
                }} />
        </div>
        {keyword && <div className={s.results} ref={list}>
            {!local && !all && <Button variant="link" size="sm" onClick={() => setAll(true)}>{t('workspace.other')}</Button>}
            {busy && <div className={s.busy}><DbNotice loading /><Button size="sm" onClick={() => {
                generation.current++; setBusy(false); setStopped(true)
            }}>{t('workspace.stop')}</Button></div>}
            {stopped && <p>{t('workspace.stopped')}</p>}
            {!!failures.length && <p role="alert">{t('workspace.partial')} · {failures.join(', ')}</p>}
            {!busy && !stopped && !hits.length && !failures.length &&
                <DbNotice>{t(!current && !all ? 'workspace.pick' : 'workspace.none')}</DbNotice>}
            {hits.map((hit, i) => {
                const pos = hit.name.toLowerCase().indexOf(keyword.toLowerCase())
                const Icon = hit.view ? Eye : Table2
                return <button key={i} aria-selected={index === i} className={s.hit} title={hit.name}
                    onClick={() => { setIndex(i); open(hit) }}>
                    <Icon size={14} />
                    <span>{pos < 0 ? hit.name : <>{hit.name.slice(0,pos)}<mark>{hit.name.slice(pos,pos+keyword.length)}</mark>{hit.name.slice(pos+keyword.length)}</>}
                        <small>{[hit.database, hit.schema].filter(Boolean).join(' / ')}</small>
                    </span>
                    <small>{engine === 'mongo' ? t('workspace.collection') : t(hit.view ? 'sqlite.view' : 'sqlite.table')}</small>
                </button>
            })}
            {!!more.length && !busy && <Button size="sm" onClick={() => {
                setMore([]); void load(more, generation.current)
            }}>{t('workspace.more')}</Button>}
        </div>}
        <div className={keyword ? s.hidden : s.tree}>{children}</div>
    </>
}
