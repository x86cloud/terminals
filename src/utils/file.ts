/**
 * 通过浏览器触发 Blob 文件下载，并自动释放 ObjectURL 内存
 */
export function downloadBlob(filename: string, blob: Blob): void {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, 1000)
}

/**
 * 将纯文本或 JSON 字符串通过浏览器直接下载为本地文件
 * @param filename 下载的文件名（含后缀）
 * @param content 文本内容
 * @param mimeType MIME 类型，默认 'text/plain;charset=utf-8'
 */
export function downloadText(
    filename: string,
    content: string,
    mimeType: string = 'text/plain;charset=utf-8'
): void {
    const blob = new Blob([content], { type: mimeType })
    downloadBlob(filename, blob)
}

export function joinRemote(dir: string, name: string): string {
    if (!dir || dir === '/') return `/${name}`
    return `${dir.replace(/\/+$/, '')}/${name}`
}

export function parentRemote(p: string): string {
    if (!p || p === '/') return '/'
    const trimmed = p.replace(/\/+$/, '')
    const idx = trimmed.lastIndexOf('/')
    if (idx <= 0) return '/'
    return trimmed.slice(0, idx)
}

// 预分配 Base64 解码查找表（0~255），提升高吞吐数据流反解性能
const b64Lookup = new Uint8Array(256)
b64Lookup.fill(255)
const b64Chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
for (let i = 0; i < b64Chars.length; i++) {
    b64Lookup[b64Chars.charCodeAt(i)] = i
}

export function base64ToBytes(b64: string): Uint8Array {
    if (!b64) return new Uint8Array(0)
    // 现代浏览器 / Chromium 128+ 原生高性能 C++ 解码分支
    if (typeof (Uint8Array as any).fromBase64 === 'function') {
        try {
            return (Uint8Array as any).fromBase64(b64)
        } catch {
            // fallback
        }
    }
    const len = b64.length
    // 高吞吐标准 Base64 快速解码路径（避免 atob 产生 DOMString 堆内存分配与垃圾回收）
    if (len > 0 && len % 4 === 0) {
        let validLen = len
        if (b64.charCodeAt(len - 1) === 61) validLen-- // '='
        if (b64.charCodeAt(len - 2) === 61) validLen-- // '='
        const byteLen = ((validLen * 3) / 4) | 0
        const bytes = new Uint8Array(byteLen)
        let p = 0
        let ok = true
        for (let i = 0; i < len; i += 4) {
            const ch0 = b64.charCodeAt(i)
            const ch1 = b64.charCodeAt(i + 1)
            const ch2 = b64.charCodeAt(i + 2)
            const ch3 = b64.charCodeAt(i + 3)
            if (ch0 > 127 || ch1 > 127 || ch2 > 127 || ch3 > 127) {
                ok = false
                break
            }
            const c0 = b64Lookup[ch0]
            const c1 = b64Lookup[ch1]
            const c2 = b64Lookup[ch2]
            const c3 = b64Lookup[ch3]
            if (c0 === 255 || c1 === 255) {
                ok = false
                break
            }
            bytes[p++] = (c0 << 2) | (c1 >> 4)
            if (p < byteLen) {
                if (c2 === 255) {
                    ok = false
                    break
                }
                bytes[p++] = ((c1 & 15) << 4) | (c2 >> 2)
            }
            if (p < byteLen) {
                if (c3 === 255) {
                    ok = false
                    break
                }
                bytes[p++] = ((c2 & 3) << 6) | c3
            }
        }
        if (ok && p === byteLen) {
            return bytes
        }
    }
    // 针对含换行符或非常规填充字符串的保底分支
    try {
        const binary = atob(b64)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        return bytes
    } catch {
        return new Uint8Array(0)
    }
}

export function bytesToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer)
    if (typeof (bytes as any).toBase64 === 'function') {
        return (bytes as any).toBase64()
    }
    let binary = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk) as unknown as number[])
    }
    return btoa(binary)
}

/**
 * 将 UTF-8 字符串安全编码为 Base64（利用标准 TextEncoder 与 bytesToBase64，替代已废弃的 unescape/escape）
 */
export function stringToBase64(str: string): string {
    if (!str) return ''
    const bytes = new TextEncoder().encode(str)
    return bytesToBase64(bytes.buffer)
}

/**
 * 将 Base64 字符串解码为 UTF-8 字符串（利用标准 TextDecoder，替代已废弃的 unescape/escape）
 */
export function base64ToString(b64: string): string {
    if (!b64) return ''
    const binary = atob(b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder().decode(bytes)
}

export const toBase64 = stringToBase64
export const fromBase64 = base64ToString
