import { createRoot } from 'react-dom/client'
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import '../../src/styles/global.css'
import i18n from '../../src/i18n'

const params = new URLSearchParams(location.search)
const conversationId = 'demo'
const calls: unknown[] = []
mockWindows('main')
mockIPC((cmd, args) => {
    calls.push({ cmd, args })
    if (cmd === 'agent_list_conversations') return [
        { id:'old', title:'历史查询', updatedAt:Date.now(), messageCount:2, preview:'数据已加载' },
    ]
    if (cmd === 'agent_get_conversation') return {
        session: { id:'old', mode:'default' },
        messages: [
            { id:'q', role:'user', content:'检查本地目录' },
            { id:'a', role:'assistant', content:'数据已加载', steps:[
                { id:'t', kind:'tool', status:'completed', title:'local_list', durationMs:53,
                    data:{ tool:'local_list', args:{path:'src'}, result:{total:3} } },
                { id:'r', kind:'content', data:{text:'数据已加载'} },
            ] },
        ],
    }
    if (cmd === 'agent_chat_send') return { conversationId, runId: 'run' }
    if (cmd === 'agent_list_subagents') return [
        { agentId:'ssh:staging', kind:'ssh', name:'staging', host:'staging.example', enabled:true, status:'idle' },
        { agentId:'mysql:shop', kind:'mysql', name:'shop', host:'localhost', enabled:false, status:'idle' },
    ]
    return []
}, { shouldMockEvents:true })

async function main() {
    const { default: AgentPage } = await import('../../src/pages/agent/AgentPage')
    const { SessionContext } = await import('../../src/contexts/SessionContext')
    await i18n.changeLanguage(params.get('lang') || 'zh-CN')
    document.documentElement.dataset.theme = params.get('theme') || 'light'
    const session = {
        consumePendingAgentPrompt: () => null,
        sessions: {ssh:[],mysql:[]},
        tools: {agent:{active:true}},
    }
    const settings = { aiEnabled:true, aiModels:[{id:'demo',name:'Demo model'}] }
    Object.assign(window, { calls, sendEvent: (type: string, payload: object, overrides: object) =>
        emit('agent:event', {type, payload, runId:'run', conversationId, ts:Date.now(), ...overrides}) })
    createRoot(document.getElementById('root')!).render(
        <SessionContext.Provider value={session as any}>
            <AgentPage settings={settings as any} />
        </SessionContext.Provider>
    )
}
void main()
