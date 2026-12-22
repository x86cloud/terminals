import { execFileSync } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const platforms = [
    ['windows-x64', 'windows-2025', 'x86_64-pc-windows-msvc', 'nsis,msi'],
    ['windows-arm64', 'windows-11-arm', 'aarch64-pc-windows-msvc', 'nsis'],
    ['macos-x64', 'macos-15-intel', 'x86_64-apple-darwin', 'dmg'],
    ['macos-arm64', 'macos-15', 'aarch64-apple-darwin', 'dmg'],
    ['linux-x64', 'ubuntu-22.04', 'x86_64-unknown-linux-gnu', 'deb,rpm,appimage'],
    ['linux-arm64', 'ubuntu-22.04-arm', 'aarch64-unknown-linux-gnu', 'deb,rpm,appimage'],
]
const extensions = { nsis: 'exe', msi: 'msi', dmg: 'dmg', deb: 'deb', rpm: 'rpm', appimage: 'AppImage' }
const read = file => readFileSync(file, 'utf8')

export function plan(tag, fallback) {
    const version = tag ? tag.replace(/^(?:release-)?[vV]?/, '') : fallback
    const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?$/.exec(version)
    if (!match || match[0] !== version || match[4]?.split('.').some(id => /^0\d+$/.test(id))) {
        throw new Error('Expected a SemVer tag such as v1.2.3, release-1.2.3 or v1.2.3-rc.1')
    }
    const [, major, minor, patch, pre, build] = match
    if ([major, minor, patch].some(n => Number(n) > 65535)) {
        throw new Error('Windows version components must fit in 16 bits')
    }
    // WiX accepts a narrower numeric version range. NSIS still ships for previews.
    const msi = !pre && !build && Number(major) <= 255 && Number(minor) <= 255
    const include = platforms.map(([name, os, target, bundles]) => ({
        name, os, target, bundles: msi ? bundles : bundles.replace(',msi', ''),
    }))
    return { tag, version, prerelease: Boolean(pre), matrix: { include } }
}

// Only called in the runner's checkout. Keep Cargo's dependency resolutions unchanged.
export function stamp(root, version) {
    const files = ['package.json', 'src-tauri/tauri.conf.json']
    const toml = join(root, 'src-tauri/Cargo.toml')
    const lock = join(root, 'src-tauri/Cargo.lock')
    const manifest = read(toml)
    const packageSection = manifest.match(/^\[package\][^\[]*/m)?.[0]
    const name = packageSection?.match(/^name\s*=\s*"([\w-]+)"/m)?.[1]
    const oldVersion = packageSection?.match(/^version\s*=\s*"([^"]+)"/m)?.[1]
    if (!name || !oldVersion) throw new Error('Missing Cargo package metadata')
    const lockfile = read(lock)
    const block = lockfile.split('[[package]]').find(part =>
        part.includes('name = "' + name + '"') && !part.includes('source = '))
    if (!block?.includes('version = "' + oldVersion + '"')) throw new Error('Cargo.lock is out of sync')
    const updated = text => text.replace(/^(version\s*=\s*")[^"]+"/m, (_, prefix) => prefix + version + '"')
    writeFileSync(toml, manifest.replace(packageSection, updated(packageSection)))
    writeFileSync(lock, lockfile.replace(block, updated(block)))
    for (const file of files) {
        const path = join(root, file)
        const json = JSON.parse(read(path))
        json.version = version
        writeFileSync(path, JSON.stringify(json, null, 2) + '\n')
    }
}

export function stage(root, version, platform) {
    const output = join(root, 'staging')
    mkdirSync(output, { recursive: true })
    for (const kind of platform.bundles.split(',')) {
        const dir = join(root, 'src-tauri/target', platform.target, 'release/bundle', kind)
        const ext = extensions[kind]
        const installers = readdirSync(dir).filter(file => file.endsWith('.' + ext))
        const file = installers[0]
        const marker = kind === 'rpm' ? '-' + version + '-' : '_' + version + '_'
        if (installers.length !== 1 || !file.includes(marker) || !statSync(join(dir, file)).size) {
            throw new Error('Expected one non-empty ' + kind + ' installer for ' + version + ' in ' + dir)
        }
        const asset = ['xTerminal', version, platform.name].join('_') + '.' + ext
        copyFileSync(join(dir, file), join(output, asset))
        console.log(asset)
    }
}

function main() {
    const { GITHUB_EVENT_NAME, GITHUB_REF_NAME, INPUT_TAG, GITHUB_OUTPUT, XTERMINAL_RELEASE_TAG } = process.env
    const [command, name] = process.argv.slice(2)
    const tag = command === 'prepare'
        ? (GITHUB_EVENT_NAME === 'push' ? GITHUB_REF_NAME : INPUT_TAG)
        : XTERMINAL_RELEASE_TAG
    const release = plan(tag || '', JSON.parse(read('src-tauri/tauri.conf.json')).version)
    if (command === 'prepare') {
        const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
        const sha = git('rev-parse', 'HEAD')
        if (tag && git('tag', '--list', tag) && git('rev-parse', 'refs/tags/' + tag + '^{commit}') !== sha) {
            throw new Error('This tag already points to a different commit. Select its ref to rebuild.')
        }
        for (const [key, value] of Object.entries({ ...release, sha })) {
            const text = typeof value === 'string' ? value : JSON.stringify(value)
            appendFileSync(GITHUB_OUTPUT, key + '=' + text + '\n')
        }
    } else if (command === 'stamp') {
        stamp('.', release.version)
    } else if (command === 'stage') {
        const platform = release.matrix.include.find(item => item.name === name)
        if (!platform) throw new Error('Unknown build platform')
        stage('.', release.version, platform)
    } else {
        throw new Error('Expected prepare, stamp or stage')
    }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
