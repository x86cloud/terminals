import { useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Inline, Modal } from '@/components/ui'

type Decision = 'save' | 'discard' | 'cancel'
interface Entry {
    name: string
    count: number
    structCount?: number
    saving: boolean
    unknown: boolean
    save: () => Promise<boolean>
    discard: () => void
}
interface Prompt {
    items: Entry[]
    resolve: (choice: Decision) => void
}
interface Registration extends Entry {
    ask: (prompt: Prompt) => void
}

// Scoped to this webview. A single decision covers the whole close operation.
const workspaces = new Map<string, Map<string, Registration>>()
let prompting = false

export async function protectDrafts(scope: string, keys?: string[]) {
    const entries = workspaces.get(scope)
    if (!entries) return true
    if (prompting) return false
    const items = Array.from(entries).filter(([key]) => !keys || keys.includes(key))
        .map(([, entry]) => entry)
    if (items.some(item => item.saving)) return false
    const dirty = items.filter(item => item.count)
    if (!dirty.length) return true
    prompting = true
    try {
        const choice = await new Promise<Decision>(resolve => dirty[0].ask({ items: dirty, resolve }))
        if (choice === 'cancel') return false
        if (choice === 'discard') {
            dirty.forEach(item => item.discard())
            return true
        }
        for (const item of dirty) {
            if (!await item.save()) return false
        }
        return true
    } finally {
        prompting = false
    }
}

export function DraftGuard({ scope, tabKey, ...entry }: Entry & { scope: string; tabKey: string }) {
    const { t } = useTranslation('db')
    const [prompt, setPrompt] = useState<Prompt | null>(null)
    useLayoutEffect(() => {
        const registry = workspaces.get(scope) || new Map<string, Registration>()
        registry.set(tabKey, { ...entry, ask: setPrompt })
        workspaces.set(scope, registry)
        return () => {
            registry.delete(tabKey)
            if (!registry.size) workspaces.delete(scope)
        }
    })
    useLayoutEffect(() => () => prompt?.resolve('cancel'), [prompt])
    if (!prompt) return null
    const choose = (choice: Decision) => {
        prompt.resolve(choice)
        setPrompt(null)
    }
    const unknown = prompt.items.some(item => item.unknown)
    const hasStructDirty = prompt.items.some(item => (item.structCount || 0) > 0)
    return <Modal open title={t('workspace.dirty')} width={480}
        onOpenChange={open => { if (!open) choose('cancel') }}
        footer={<Inline gap={8} justify="end">
            <Button onClick={() => choose('cancel')}>{t('workspace.cancel')}</Button>
            <Button variant="danger" onClick={() => choose('discard')}>{t('workspace.discard')}</Button>
            <Button variant="primary" disabled={unknown || hasStructDirty} onClick={() => choose('save')}>{t('workspace.save')}</Button>
        </Inline>}>
        <div style={{ maxHeight: '45vh', overflow: 'auto', overflowWrap: 'anywhere' }}>
            {prompt.items.map(({ name, count }, i) => <p key={i}>{t('workspace.dirtyRows', { name, count })}</p>)}
            {hasStructDirty && <p>{t('workspace.structDirty')}</p>}
            {unknown && <p>{t('workspace.uncertain')}</p>}
        </div>
    </Modal>
}
