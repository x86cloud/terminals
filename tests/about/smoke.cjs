// Run with Playwright and Chrome. Tauri IPC and all browser requests are mocked.
const {chromium} = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function main() {
    const {build} = await import('vite')
    const {output} = await build({logLevel:'error',build:{write:false,rollupOptions:{input:'tests/about/index.html'}}})
    const browser = await chromium.launch({channel:'chrome',headless:true})
    try {
        const page = await browser.newPage()
        const errors = []
        page.setDefaultTimeout(5000)
        page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
        await page.addInitScript(() => Object.defineProperty(navigator,'clipboard',{
            value:{writeText: async value => { window.copied = value }},
        }))
        await page.route('**/*', route => {
            const file = new URL(route.request().url()).pathname.slice(1)
            if (file.endsWith('favicon.svg')) return route.fulfill({path:'public/favicon.svg'})
            const data = output.find(o => o.fileName === file)
            const contentType = file.endsWith('js') ? 'text/javascript' : file.endsWith('css') ? 'text/css' : 'text/html;charset=utf-8'
            return data ? route.fulfill({body:data.code || data.source,contentType}) : route.abort()
        })
        const button = name => page.getByRole('button',{name,exact:true})
        const show = async (params = '', width = 1200, height = 760) => {
            await page.setViewportSize({width,height})
            await page.goto('http://localhost/tests/about/index.html?' + params)
            await button(params.includes('en-US') ? 'About' : '关于应用').click()
        }
        const shot = async name => {
            if (process.env.OUT) await page.screenshot({path:path.join(process.env.OUT, name + '.png'),animations:'disabled'})
        }
        const complete = value => page.evaluate(v => window.complete(v), value)
        const checks = () => page.evaluate(() => window.calls.filter(c => c.cmd === 'check_for_updates').length)
        await show()
        await page.getByText('v1.1.1',{exact:true}).waitFor()
        await shot('about-idle')
        assert.equal(await checks(),0)
        await button('检查更新').click()
        await page.getByText('正在检查更新…').waitFor()
        await page.evaluate(() => window.checkUpdates(true))
        assert.equal(await checks(),1)
        await complete('v1.2.0')
        await page.getByText('发现新版本 v1.2.0').waitFor()
        assert.equal(await page.locator('details em').count(),0)
        await shot('about-release')
        await button('复制链接').click()
        const url = 'https://github.com/x86cloud/terminals/releases/tag/v1.2.0'
        assert.equal(await page.evaluate(() => window.copied),url)
        await button('前往下载').click()
        assert.equal(await page.evaluate(() => window.calls.find(c => c.cmd === 'open_browser').args.targetUrl),url)
        await button('复制信息').click()
        assert.match(await page.evaluate(() => window.copied), /b15aecef/)
        await button('外观与通用').click()
        await button('关于应用').click()
        await button('重新检查').click()
        await complete('rateLimit')
        await page.getByText(/请求次数已达上限/).waitFor()
        await button('重试').click()
        await complete('v1.1.1')
        await page.getByText('暂无可用更新').waitFor()
        assert.equal(await checks(),3)
        await show('auto&lang=en-US&theme=dark',960,600)
        await page.getByText('Checking for updates…').waitFor()
        await complete('v1.2.0')
        await button('View downloads').waitFor()
        await shot('about-dark')
        assert.equal(await checks(),1)
        await page.getByRole('switch').click()
        assert.equal(await page.getByRole('switch').getAttribute('aria-checked'),'false')
        await page.goto('http://localhost/tests/about/index.html?auto&noNotes')
        await page.waitForFunction(() => typeof window.complete === 'function')
        await complete('v1.2.0')
        await page.getByRole('link',{name:/xTerminal v1.2.0/}).click()
        assert.equal(await page.evaluate(() => window.calls.find(c => c.cmd === 'open_browser').args.targetUrl),url)
        await button('关于应用').click()
        await page.getByText(/前往 GitHub 发布页查看版本详情/).waitFor()
        assert.equal(await checks(),1)
        await show('missing')
        await page.getByRole('alert').waitFor()
        assert.equal(await page.getByText('v1.1.1').count(),0)
        assert.deepEqual(errors,[])
        console.log('About, startup, manual checks, errors, retry, version fallback and release links passed')
    } finally {
        await browser.close()
    }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
