// Run after pnpm build with Playwright and Chrome available. No real tray actions.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const path = require('node:path')

async function smoke() {
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    try {
        const page = await browser.newPage({ viewport: { width: 206, height: 110 }, deviceScaleFactor: 2 })
        page.setDefaultTimeout(4000)
        const errors = []
        page.on('pageerror', error => errors.push(error.message))
        await page.route('**/*', route => {
            const file = new URL(route.request().url()).pathname
            if (!/^\/(tray\.html|assets\/[\w.-]+\.(css|js))$/.test(file)) return route.abort()
            return route.fulfill({ path: path.join('dist', file) })
        })
        await page.addInitScript(() => {
            window.actions = []
            window.__TAURI_INTERNALS__ = {
                invoke: async (command, { action }) => {
                    if (command !== 'tray_menu_action') throw Error(command)
                    window.actions.push(action)
                },
            }
            window.preferences = (language, themeMode) => {
                localStorage.setItem('xterminal:app_settings', JSON.stringify({ language, themeMode }))
                window.dispatchEvent(new Event('storage'))
            }
            window.preferences('zh-CN', 'light')
        })
        await page.goto('http://localhost/tray.html')
        const show = page.getByRole('menuitem', { name: '显示主界面' })
        const quit = page.getByRole('menuitem', { name: '退出程序' })
        const shot = async name => {
            if (process.env.OUT) await page.screenshot({path: path.join(process.env.OUT, name + '.png'), omitBackground: true})
        }
        await show.hover()
        await shot('tray-show')
        await show.click()
        await page.keyboard.press('ArrowDown')
        assert.equal(await page.evaluate(() => document.activeElement.id), 'quit')
        await page.keyboard.press('Escape')
        await page.keyboard.press('Home')
        await page.keyboard.press('Enter')
        await page.mouse.click(2, 2)
        await page.evaluate(() => preferences('zh-CN', 'dark'))
        assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
        await quit.hover()
        await shot('tray-quit')
        await quit.click()
        assert.deepEqual(await page.evaluate(() => actions), ['ready', 'show', 'dismiss', 'show', 'dismiss', 'quit'])
        await page.evaluate(() => preferences('en-US', 'light'))
        await page.getByText('Show xTerminal').waitFor()
        await page.getByText('Quit xTerminal').waitFor()
        assert.ok(await page.locator('button').evaluateAll(items => items.every(i => i.scrollWidth <= i.clientWidth)))
        assert.deepEqual(errors, [])
        console.log('Tray menu actions, keyboard, themes and labels passed')
    } finally {
        await browser.close()
    }
}

smoke().catch(error => { console.error(error); process.exitCode = 1 })
