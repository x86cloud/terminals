// Run from project root with Playwright and Chrome. All IPC and HTTP are mocked.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function testChat(p) {
    p.setDefaultTimeout(5500)
    const errors = []
    p.on('pageerror', error => errors.push(error.message))
    async function go(width, height, params = '') {
        await p.setViewportSize({width, height})
        await p.goto('http://localhost/tests/agent/index.html?' + params)
        await p.locator('textarea').waitFor()
    }
    const button = name => p.getByRole('button', { name, exact: true })
    const shot = async name => {
        if (!process.env.OUT) return
        await p.mouse.move(1, 1)
        await p.waitForTimeout(240)
        await p.screenshot({path: path.join(process.env.OUT, name + '.png'), animations: 'disabled'})
    }
    const send = (type,payload,overrides)=>p.evaluate(args=>window.sendEvent(...args),[type,payload,overrides])
    const chat=async(look=false)=>{
        await p.locator('textarea').fill('帮我检查项目里的订单查询逻辑，并运行相关测试。')
        await p.locator('textarea').press('Enter')
        await p.waitForFunction(() => window.calls.some(c => c.cmd === 'agent_chat_send'))
        await p.locator('[data-transcript]').waitFor()
        await send('reasoning_chunk',{chunk:'**检查范围**\n\n订单查询、筛选条件和对应的回归测试。'},{ts:Date.now()-2300})
        if (look) await p.getByRole('button',{name:/思考中/}).click()
        await send('content_chunk',{chunk:'我会先核对查询条件，再运行订单模块的测试。'})
        for(const path of ['src/orders/index.ts','src/orders/query.ts','tests/orders.test.ts']){
            await send('tool_start',{stepId:path,tool:'local_read',args:{path}})
            await send('tool_end',{stepId:path,tool:'local_read',status:'completed',durationMs:162,result:'export const PAGE_SIZE = 50'})
        }
        await send('tool_start',{stepId:'search',tool:'wiki_search',args:{query:'订单分页'}})
        await send('tool_end',{stepId:'search',tool:'wiki_search',status:'completed',durationMs:180,result:'订单列表默认按创建时间降序排列。'})
        await send('tool_start',{stepId:'test',tool:'ssh_exec',args:{command:'pnpm test -- orders', reason:'验证订单列表的分页和筛选'}})
    }
    const finish=async()=>{
        await send('exec_output',{stepId:'test',stdout:'✓ tests/orders.test.ts (12 tests)\n\nTest Files  1 passed\n     Tests  12 passed',exitCode:0,durationMs:1800})
        await send('content_chunk',{chunk:'订单模块的 **12 项测试全部通过**。查询默认按创建时间降序排列，每页返回 `50` 条记录。'})
        await send('run_end',{status:'completed'},{ts:Date.now()+9400})
    }
    await go(1260, 780)
    await shot('agent-home')
    await button('梳理当前项目结构').click()
    await p.waitForFunction(() => document.querySelector('textarea').value === '梳理当前项目结构')
    await p.locator('textarea').fill('/plan')
    await p.keyboard.press('Enter')
    await p.getByText('Plan',{exact:true}).waitFor()
    await button('关闭').click()
    await p.locator('textarea').fill('@stag')
    await p.keyboard.press('Enter')
    assert.match(await p.locator('textarea').inputValue(), /@ssh:staging/)
    await chat()
    await p.getByText('已读取 3 个文件').waitFor()
    await finish()
    const processHead = p.locator('button[class*="processHead"]')
    await p.getByText(/用时/).waitFor()
    assert.equal(await processHead.getAttribute('aria-expanded'), 'false')
    await processHead.press('Enter')
    await p.getByText('执行命令',{exact:true}).click()
    await p.getByText(/12 passed/).waitFor()
    await shot('agent-activity')
    await p.getByText('已读取 3 个文件').click()
    await p.getByText('src/orders/index.ts').click()
    await p.getByText('export const PAGE_SIZE = 50').waitFor()
    await button('复制返回结果').click()
    await p.getByRole('button',{name:'已复制'}).first().waitFor()
    assert.equal(await p.evaluate(() => window.copied), 'export const PAGE_SIZE = 50')
    console.log('Composer, grouping, keyboard disclosure and copy passed')

    await go(960,600,'theme=dark')
    await chat(true)
    await p.getByText('检查范围').waitFor()
    await shot('agent-running')
    await finish()
    await p.getByText(/用时/).waitFor()
    await p.getByText('检查范围').waitFor()
    await processHead.click()
    await shot('agent-done')
    await go(690,600)
    await chat()
    await processHead.click()
    await send('tool_start',{stepId:'child',tool:'dispatch_task',args:{agent_id:'ssh:staging',task:'检查测试状态'}})
    await send('subagent_link',{stepId:'child',subRunId:'sub',name:'staging'})
    const sub = {parentRunId:'run',runId:'sub'}
    await send('approval_request',{approvalId:'confirm',command:'pnpm test',reason:'运行回归测试'},sub)
    await button('拒绝').click()
    await p.waitForFunction(() => window.calls.some(c => c.cmd === 'agent_approval_respond' && c.args.decision === 'deny'))
    await send('approval_resolved',{approvalId:'confirm',decision:'deny'},sub)
    await send('ask_user',{askId:'choice',questions:[{question:'选择范围',options:['当前项目','全部项目']}]})
    await button('当前项目').click()
    await button('提交回答').click()
    await p.waitForFunction(() => window.calls.some(c => c.cmd === 'agent_ask_user_respond'))
    await send('ask_user_resolved',{askId:'choice',answers:{q_0:'当前项目'}})
    await send('approval_request',{approvalId:'aborted',command:'pnpm test'})
    await button('拒绝').waitFor()
    await send('run_end',{status:'cancelled'})
    await processHead.click()
    await p.getByText('审批已取消').waitFor()
    assert.equal(await button('拒绝').count(), 0)
    await p.getByText('已取消',{exact:true}).first().waitFor()
    console.log('Manual expansion, nested approvals, questions and cancellation passed')

    await go(960,600)
    await chat()
    for (const [status, label] of [['partial','部分完成'], ['failed','失败'], ['success','已完成']]) {
        const task = '复核服务 ' + status
        const call = {stepId:status, tool:'dispatch_task'}
        await send('tool_start',{...call, args:{agent_id:'ssh:staging',task}})
        const child = {parentRunId:'run',runId:'sub-' + status}
        await send('subagent_link',{stepId:status,subRunId:child.runId,name:'staging'})
        if (status === 'success') {
            const probe = {stepId:'probe',tool:'ssh_health'}
            await send('tool_start',{...probe,args:{}},child)
            await send('tool_end',{...probe,status:'completed',result:JSON.stringify({metrics:{load1:0.25}})},child)
        }
        const raw = JSON.stringify({status:'success', summary:'模型原始报告'})
        await send('content_chunk',{chunk:raw},child)
        await send('run_end',{status:'completed',content:raw},child)
        await send('tool_end',{...call, status:'completed', result:JSON.stringify({
            status, summary:'检查结果 '+status, keyOutput:'探测记录 '+status, conclusion:'建议 '+status,
        })})
        const card = p.getByRole('button', {name:new RegExp(task)})
        await card.getByText(label, {exact:true}).waitFor()
        await card.click()
        if (status === 'success') {
            await p.getByText('主机资源巡检',{exact:true}).click()
            await p.getByText(/"load1": 0.25/).waitFor()
        }
        await p.getByText('探测记录 '+status, {exact:true}).waitFor()
        await p.getByText('建议 '+status, {exact:true}).waitFor()
        assert.equal(await p.getByText(/模型原始报告/).count(), 0)
    }
    console.log('Sub-agent partial, failed and verified reports passed')

    await go(960,600,'lang=en-US&theme=dark')
    await chat()
    await send('exec_output',{stepId:'test',stderr:'Fixture error',exitCode:1,durationMs:250})
    await send('run_end',{status:'failed'})
    await p.getByText('1 failed',{exact:true}).waitFor()
    await p.getByText('Command',{exact:true}).first().click()
    await p.getByText('Fixture error').waitFor()
    await go(960,600)
    await chat()
    await send('content_chunk',{chunk:'列表内容\n'.repeat(90)})
    const scroll = p.locator('[data-transcript]')
    await p.waitForFunction(() => document.querySelector('[data-transcript]').scrollTop > 300)
    await scroll.evaluate(el => { el.scrollTop = 60 })
    await button('回到最新消息').waitFor()
    await send('content_chunk',{chunk:'最新消息'})
    await p.waitForTimeout(120)
    assert.equal(await scroll.evaluate(el => el.scrollTop),60)
    await button('回到最新消息').click()
    await button('回到最新消息').waitFor({state:'hidden'})
    await go(1260,780)
    await p.getByText(/历史 \(1\)/).click()
    await p.getByText('历史查询',{exact:true}).click()
    await p.getByText('查看目录').click()
    await p.getByText(/"total": 3/).waitFor()
    assert.equal(await p.locator('[data-transcript]').getByText('数据已加载',{exact:true}).count(),1)
    assert.deepEqual(errors,[])
    console.log('Error states and scrolling passed')
}

async function main() {
    const { build } = await import('vite')
    const {output} = await build({ logLevel:'error', build:{write:false, rollupOptions:{input:'tests/agent/index.html'}} })
    const browser = await chromium.launch({channel:'chrome',headless:true})
    try {
        const page = await browser.newPage()
        await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: async text => { window.copied = text } },
        }))
        await page.route('**/*',route => {
            const file = new URL(route.request().url()).pathname.slice(1)
            const data = output.find(o => o.fileName === file)
            const contentType = file.endsWith('js') ? 'text/javascript' : file.endsWith('css') ? 'text/css' : 'text/html;charset=utf-8'
            return data ? route.fulfill({body:data.code || data.source, contentType}) : route.abort()
        })
        await testChat(page)
    } finally {
        await browser.close()
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
