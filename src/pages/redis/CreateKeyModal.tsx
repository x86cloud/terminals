import { useState, useMemo } from 'react'
import { Modal, Input, InputNumber, Segmented, Button, Inline, Tag, Alert, Select } from '@/components/ui'
import { Plus, Trash2, Sparkles, Minimize2, Key, Database, Clock, Layers, ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CodeEditor from '@/components/CodeEditor'

export type RedisKeyType = 'string' | 'hash' | 'list' | 'set' | 'zset'

interface HashPair {
    field: string
    value: string
}

interface ZSetPair {
    member: string
    score: number
}

interface Props {
    open: boolean
    currentDb: number
    onClose: () => void
    onCreate: (key: string, type: RedisKeyType, serializedValue: string, ttl: number, overwrite: boolean) => Promise<void>
}

export default function CreateKeyModal({ open, currentDb, onClose, onCreate }: Props) {
    const { t } = useTranslation('redis')
    const [key, setKey] = useState('')
    const [type, setType] = useState<RedisKeyType>('string')
    const [ttl, setTtl] = useState<number>(-1)
    const [overwrite, setOverwrite] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    // String
    const [stringValue, setStringValue] = useState('{\n  "msg": "hello redis"\n}')

    // Hash
    const [hashPairs, setHashPairs] = useState<HashPair[]>([
        { field: 'name', value: 'Terminal' },
        { field: 'version', value: '3.0' },
    ])

    // List
    const [listItems, setListItems] = useState<string[]>(['item_1', 'item_2'])

    // Set
    const [setMembers, setSetMembers] = useState<string[]>(['member_1', 'member_2'])

    // ZSet
    const [zsetPairs, setZsetPairs] = useState<ZSetPair[]>([
        { member: 'item_1', score: 10 },
        { member: 'item_2', score: 20 },
    ])

    const ttlPresets = useMemo(() => [
        { label: t('header.ttlForever'), value: -1 },
        { label: t('header.preset1m'), value: 60 },
        { label: t('header.preset1h'), value: 3600 },
        { label: t('header.preset1d'), value: 86400 },
        { label: t('header.preset7d'), value: 604800 },
        { label: t('header.preset30d'), value: 2592000 },
    ], [t])

    // JSON helpers for string
    const beautifyJson = () => {
        try {
            const obj = JSON.parse(stringValue)
            setStringValue(JSON.stringify(obj, null, 2))
        } catch {
            setError(t('viewers.string.notJsonWarn'))
        }
    }

    const minifyJson = () => {
        try {
            const obj = JSON.parse(stringValue)
            setStringValue(JSON.stringify(obj))
        } catch {
            setError(t('viewers.string.notJsonWarn'))
        }
    }

    const resetForm = () => {
        setKey('')
        setType('string')
        setTtl(-1)
        setOverwrite(false)
        setError('')
        setStringValue('{\n  "msg": "hello redis"\n}')
        setHashPairs([
            { field: 'name', value: 'Terminal' },
            { field: 'version', value: '3.0' },
        ])
        setListItems(['item_1', 'item_2'])
        setSetMembers(['member_1', 'member_2'])
        setZsetPairs([
            { member: 'item_1', score: 10 },
            { member: 'item_2', score: 20 },
        ])
    }

    const handleCreate = async () => {
        const trimmedKey = key.trim()
        if (!trimmedKey) {
            setError(t('create.reqKeyName'))
            return
        }

        let serialized = ''

        if (type === 'string') {
            serialized = stringValue
        } else if (type === 'hash') {
            const valid = hashPairs.filter((p) => p.field.trim() !== '')
            if (valid.length === 0) {
                setError(t('create.reqHashField'))
                return
            }
            const lines: string[] = []
            valid.forEach((p) => {
                lines.push(p.field.trim(), p.value)
            })
            serialized = lines.join('\n')
        } else if (type === 'list') {
            const valid = listItems.map((i) => i.trim()).filter(Boolean)
            if (valid.length === 0) {
                setError(t('create.reqListItem'))
                return
            }
            serialized = valid.join('\n')
        } else if (type === 'set') {
            const valid = setMembers.map((i) => i.trim()).filter(Boolean)
            if (valid.length === 0) {
                setError(t('create.reqSetMember'))
                return
            }
            serialized = valid.join('\n')
        } else if (type === 'zset') {
            const valid = zsetPairs.filter((p) => p.member.trim() !== '')
            if (valid.length === 0) {
                setError(t('create.reqZsetMember'))
                return
            }
            const lines: string[] = []
            valid.forEach((p) => {
                lines.push(p.member.trim(), String(p.score))
            })
            serialized = lines.join('\n')
        }

        setBusy(true)
        setError('')
        try {
            await onCreate(trimmedKey, type, serialized, ttl, overwrite)
            resetForm()
            onClose()
        } catch (e: any) {
            setError(e.message || String(e))
        } finally {
            setBusy(false)
        }
    }

    return (
        <Modal
            open={open}
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600 }}>
                    <Key size={16} color="var(--accent)" />
                    <span>{t('create.title')}</span>
                    <Tag tone="blue" style={{ marginLeft: 4, borderRadius: 10, fontSize: 11 }}>
                        DB {currentDb}
                    </Tag>
                </div>
            }
            closable={false}
            width={660}
            onOpenChange={(v) => { if (!v) onClose() }}
            footer={
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
                    <Button onClick={onClose} disabled={busy}>
                        {t('viewers.common.cancel')}
                    </Button>
                    <Button variant="primary" loading={busy} onClick={handleCreate} style={{ minWidth: 80 }}>
                        {t('create.createBtn')}
                    </Button>
                </div>
            }
            destroyOnClose
        >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 4 }}>
                {error && <Alert variant="error" title={error} closable onClose={() => setError('')} />}

                {/* 1. 键名与 TTL 并排两栏网格 */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: 14 }}>
                    <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Database size={13} color="var(--accent)" />
                            <span>{t('create.keyName')} <span style={{ color: '#ef4444' }}>*</span></span>
                        </div>
                        <Input
                            placeholder={t('create.keyNamePlaceholder')}
                            value={key}
                            onChange={(e) => setKey(e.target.value)}
                            autoFocus
                        />
                    </div>

                    <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <Clock size={13} color="var(--accent)" />
                                <span>{t('create.ttl')}</span>
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--text-dim)', fontWeight: 400 }}>{t('create.secondsPermanent')}</span>
                        </div>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <InputNumber
                                style={{ flex: 1 }}
                                value={ttl}
                                onValueChange={(v) => setTtl(v ?? -1)}
                                placeholder={t('create.ttlForever')}
                            />
                            <Select
                                value={ttlPresets.some((p) => p.value === ttl) ? ttl : undefined}
                                placeholder={t('create.quickPresets')}
                                onValueChange={(v) => setTtl(v)}
                                style={{ width: 105 }}
                                options={ttlPresets}
                            />
                        </div>
                    </div>
                </div>

                {/* 2. 数据类型与覆盖策略并排两栏网格（与键名/TTL 对齐） */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: 14 }}>
                    <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Layers size={13} color="var(--accent)" />
                            <span>{t('create.keyType')}</span>
                        </div>
                        <Segmented
                            block
                            value={type}
                            onValueChange={(v) => setType(v as RedisKeyType)}
                            options={[
                                { label: 'String', value: 'string' },
                                { label: 'Hash', value: 'hash' },
                                { label: 'List', value: 'list' },
                                { label: 'Set', value: 'set' },
                                { label: 'ZSet', value: 'zset' },
                            ]}
                        />
                    </div>

                    <div>
                        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 5 }}>
                            <ShieldAlert size={13} color={overwrite ? 'var(--warn)' : 'var(--accent)'} />
                            <span>{t('create.overwritePolicy', '已存在 Key 策略')}</span>
                        </div>
                        <Segmented
                            block
                            value={overwrite ? 'overwrite' : 'deny'}
                            onValueChange={(v) => setOverwrite(v === 'overwrite')}
                            options={[
                                { label: t('create.denyOverwrite', '禁止覆盖'), value: 'deny' },
                                {
                                    label: (
                                        <span style={overwrite ? { color: 'var(--warn-text)', fontWeight: 600 } : undefined}>
                                            {t('create.allowOverwriteShort', '允许覆盖')}
                                        </span>
                                    ),
                                    value: 'overwrite',
                                },
                            ]}
                        />
                    </div>
                </div>

                {/* 3. 动态数据表单 */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span>{t('create.dataContent')}</span>
                        {type === 'string' && (
                            <Inline gap={6}>
                                <Button size="sm" variant="secondary" icon={<Sparkles size={11} />} onClick={beautifyJson}>
                                    {t('create.formatJson')}
                                </Button>
                                <Button size="sm" variant="secondary" icon={<Minimize2 size={11} />} onClick={minifyJson}>
                                    {t('create.compressJson')}
                                </Button>
                            </Inline>
                        )}
                    </div>

                    {/* String Form */}
                    {type === 'string' && (
                        <div style={{ border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden' }}>
                            <CodeEditor
                                value={stringValue}
                                onChange={setStringValue}
                                lang={/^\s*[[{]/.test(stringValue) ? 'json' : 'plain'}
                                height="160px"
                                lineNumbers={false}
                                bordered={false}
                                placeholder={t('create.strPlaceholder')}
                            />
                        </div>
                    )}

                    {/* Hash Form */}
                    {type === 'hash' && (
                        <div style={{
                            background: 'var(--bg-2)',
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            maxHeight: 220,
                            overflowY: 'auto'
                        }}>
                            {hashPairs.map((pair, idx) => (
                                <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                    <Input
                                        size="sm"
                                        style={{ width: 160 }}
                                        placeholder={t('create.hashFieldPlaceholder')}
                                        value={pair.field}
                                        onChange={(e) => {
                                            const copy = [...hashPairs]
                                            copy[idx].field = e.target.value
                                            setHashPairs(copy)
                                        }}
                                    />
                                    <Input
                                        size="sm"
                                        style={{ flex: 1 }}
                                        placeholder={t('create.hashValuePlaceholder')}
                                        value={pair.value}
                                        onChange={(e) => {
                                            const copy = [...hashPairs]
                                            copy[idx].value = e.target.value
                                            setHashPairs(copy)
                                        }}
                                    />
                                    <Button
                                        size="sm"
                                        variant="danger-ghost"
                                        icon={<Trash2 size={13} />}
                                        disabled={hashPairs.length <= 1}
                                        onClick={() => setHashPairs(hashPairs.filter((_, i) => i !== idx))}
                                    />
                                </div>
                            ))}
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={<Plus size={12} />}
                                onClick={() => setHashPairs([...hashPairs, { field: '', value: '' }])}
                                style={{ alignSelf: 'flex-start', marginTop: 2 }}
                            >
                                {t('create.addField')}
                            </Button>
                        </div>
                    )}

                    {/* List Form */}
                    {type === 'list' && (
                        <div style={{
                            background: 'var(--bg-2)',
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            maxHeight: 220,
                            overflowY: 'auto'
                        }}>
                            {listItems.map((item, idx) => (
                                <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                    <Tag style={{ margin: 0, fontSize: 11, minWidth: 32, textAlign: 'center' }}>#{idx + 1}</Tag>
                                    <Input
                                        size="sm"
                                        style={{ flex: 1 }}
                                        placeholder={t('create.listItemPlaceholder', { idx: idx + 1 })}
                                        value={item}
                                        onChange={(e) => {
                                            const copy = [...listItems]
                                            copy[idx] = e.target.value
                                            setListItems(copy)
                                        }}
                                    />
                                    <Button
                                        size="sm"
                                        variant="danger-ghost"
                                        icon={<Trash2 size={13} />}
                                        disabled={listItems.length <= 1}
                                        onClick={() => setListItems(listItems.filter((_, i) => i !== idx))}
                                    />
                                </div>
                            ))}
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={<Plus size={12} />}
                                onClick={() => setListItems([...listItems, ''])}
                                style={{ alignSelf: 'flex-start', marginTop: 2 }}
                            >
                                {t('create.addItem')}
                            </Button>
                        </div>
                    )}

                    {/* Set Form */}
                    {type === 'set' && (
                        <div style={{
                            background: 'var(--bg-2)',
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            maxHeight: 220,
                            overflowY: 'auto'
                        }}>
                            {setMembers.map((member, idx) => (
                                <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                    <Input
                                        size="sm"
                                        style={{ flex: 1 }}
                                        placeholder={t('create.setMemberPlaceholder', { idx: idx + 1 })}
                                        value={member}
                                        onChange={(e) => {
                                            const copy = [...setMembers]
                                            copy[idx] = e.target.value
                                            setSetMembers(copy)
                                        }}
                                    />
                                    <Button
                                        size="sm"
                                        variant="danger-ghost"
                                        icon={<Trash2 size={13} />}
                                        disabled={setMembers.length <= 1}
                                        onClick={() => setSetMembers(setMembers.filter((_, i) => i !== idx))}
                                    />
                                </div>
                            ))}
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={<Plus size={12} />}
                                onClick={() => setSetMembers([...setMembers, ''])}
                                style={{ alignSelf: 'flex-start', marginTop: 2 }}
                            >
                                {t('create.addMember')}
                            </Button>
                        </div>
                    )}

                    {/* ZSet Form */}
                    {type === 'zset' && (
                        <div style={{
                            background: 'var(--bg-2)',
                            border: '1px solid var(--border)',
                            borderRadius: 6,
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            maxHeight: 220,
                            overflowY: 'auto'
                        }}>
                            {zsetPairs.map((pair, idx) => (
                                <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                    <Input
                                        size="sm"
                                        style={{ flex: 1 }}
                                        placeholder={t('create.zsetMemberPlaceholder')}
                                        value={pair.member}
                                        onChange={(e) => {
                                            const copy = [...zsetPairs]
                                            copy[idx].member = e.target.value
                                            setZsetPairs(copy)
                                        }}
                                    />
                                    <InputNumber
                                        size="sm"
                                        style={{ width: 130 }}
                                        placeholder={t('create.zsetScorePlaceholder')}
                                        value={pair.score}
                                        onValueChange={(v) => {
                                            const copy = [...zsetPairs]
                                            copy[idx].score = v ?? 0
                                            setZsetPairs(copy)
                                        }}
                                    />
                                    <Button
                                        size="sm"
                                        variant="danger-ghost"
                                        icon={<Trash2 size={13} />}
                                        disabled={zsetPairs.length <= 1}
                                        onClick={() => setZsetPairs(zsetPairs.filter((_, i) => i !== idx))}
                                    />
                                </div>
                            ))}
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={<Plus size={12} />}
                                onClick={() => setZsetPairs([...zsetPairs, { member: '', score: 0 }])}
                                style={{ alignSelf: 'flex-start', marginTop: 2 }}
                            >
                                {t('create.addZsetMember')}
                            </Button>
                        </div>
                    )}
                </div>
            </div>
        </Modal>
    )
}
