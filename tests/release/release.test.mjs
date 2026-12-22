import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { plan, stage, stamp } from '../../.github/scripts/release.mjs'

function workspace(t) {
    const root = mkdtempSync(join(tmpdir(), 'xterminal-release-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    return root
}

test('normalizes supported tag prefixes and keeps the original tag', () => {
    for (const tag of ['1.10.3', 'v1.10.3', 'V1.10.3', 'release-1.10.3', 'release-v1.10.3']) {
        const release = plan(tag)
        assert.equal(release.version, '1.10.3')
        assert.equal(release.tag, tag)
        assert.equal(release.prerelease, false)
    }
    assert.equal(plan('', '1.2.3').tag, '')
    assert.equal(plan('', '1.2.3').version, '1.2.3')
})

test('rejects malformed and non-portable tags before building', () => {
    for (const tag of ['vnext', 'v1.0', '1.2.03', 'v1.0.0-rc.01', 'v1.0.0\nkey=true', 'v1.0.0; echo test', 'v1.0.65536']) {
        assert.throws(() => plan(tag))
    }
})

test('preview versions keep all architectures without incompatible MSI builds', () => {
    const { version, prerelease, matrix } = plan('release-v2.0.0-rc.1')
    assert.equal(version, '2.0.0-rc.1')
    assert.equal(prerelease, true)
    assert.equal(matrix.include.length, 6)
    assert.equal(matrix.include.find(entry => entry.name === 'windows-x64').bundles, 'nsis')
})

test('applies the same version to all manifests and changes only the root crate in the lockfile', t => {
    const root = workspace(t)
    mkdirSync(join(root, 'src-tauri'))
    const files = ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']
    for (const file of files) copyFileSync(file, join(root, file))
    const version = '12.34.56-rc.1'
    stamp(root, version)
    const read = file => readFileSync(join(root, file), 'utf8')
    for (const file of files.slice(0, 2)) assert.equal(JSON.parse(read(file)).version, version)
    for (const file of files.slice(2)) {
        const original = readFileSync(file, 'utf8')
        const expected = original.replace(/(name = "terminal_v4"\r?\nversion = ")[^"]+/, (_, prefix) => prefix + version)
        assert.notEqual(expected, original)
        assert.equal(read(file), expected)
    }
})

test('stages all eleven stable installers without name collisions', t => {
    const root = workspace(t)
    const {version, matrix} = plan('v2.5.8')
    const extensions = {nsis:'exe', msi:'msi', appimage:'AppImage'}
    for (const platform of matrix.include) {
        for (const kind of platform.bundles.split(',')) {
            const dir = join(root, 'src-tauri/target', platform.target, 'release/bundle', kind)
            mkdirSync(dir, {recursive:true})
            const file = kind === 'rpm' ? 'xTerminal-2.5.8-1.x86_64.rpm'
                : 'xTerminal_2.5.8_test.' + (extensions[kind] || kind)
            writeFileSync(join(dir, file), platform.name)
        }
        stage(root, version, platform)
    }
    assert.equal(readdirSync(join(root, 'staging')).length, 11)
    assert.throws(() => stage(root, '2.5.9', matrix.include[0]))
    assert.throws(() => stage(root, '2.5', matrix.include[0]))
    assert.throws(() => stage(workspace(t), version, matrix.include[0]))
})
