export const MAX_COMPOSER_IMAGES = 5
export const MAX_IMAGE_EDGE = 1600
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024

export interface ImageBatchResult {
    images: string[]
    skippedNonImage: number
    limitReached: boolean
    oversized: number
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i

function isImageFile(file: File): boolean {
    if (file.type && file.type.startsWith('image/')) return true
    return IMAGE_EXT_RE.test(file.name)
}

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image()
        img.onload = () => resolve(img)
        img.onerror = () => reject(new Error('Failed to decode image'))
        img.src = src
    })
}

function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                resolve(reader.result)
            } else {
                reject(new Error('Invalid file data'))
            }
        }
        reader.onerror = () => reject(reader.error || new Error('Failed to read file'))
        reader.readAsDataURL(file)
    })
}

function hasTransparentPixel(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
    const { data } = ctx.getImageData(0, 0, width, height)
    for (let i = 3; i < data.length; i += 4) {
        if (data[i] < 255) return true
    }
    return false
}

function estimateDataUrlBytes(dataUrl: string): number {
    const commaIdx = dataUrl.indexOf(',')
    if (commaIdx < 0) return dataUrl.length
    const base64Len = dataUrl.length - (commaIdx + 1)
    return Math.floor((base64Len * 3) / 4)
}

/**
 * Resize and compress a single image File to a DataURL capped by longest edge and byte size.
 */
async function compressImageToDataUrl(file: File): Promise<string | null> {
    const rawDataUrl = await readFileAsDataUrl(file)
    const img = await loadImage(rawDataUrl)

    const srcW = img.naturalWidth || img.width
    const srcH = img.naturalHeight || img.height
    if (srcW <= 0 || srcH <= 0) return null

    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(srcW, srcH))
    const targetW = Math.max(1, Math.round(srcW * scale))
    const targetH = Math.max(1, Math.round(srcH * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
        return estimateDataUrlBytes(rawDataUrl) <= MAX_IMAGE_BYTES ? rawDataUrl : null
    }

    ctx.drawImage(img, 0, 0, targetW, targetH)

    const isPng = file.type === 'image/png' || /\.png$/i.test(file.name)
    const preserveAlpha = isPng && hasTransparentPixel(ctx, targetW, targetH)

    if (preserveAlpha) {
        const pngUrl = canvas.toDataURL('image/png')
        if (estimateDataUrlBytes(pngUrl) <= MAX_IMAGE_BYTES) {
            return pngUrl
        }
    }

    // Try WebP first, then fall back to JPEG across decreasing quality steps to stay under MAX_IMAGE_BYTES.
    const mimeCandidates = ['image/webp', 'image/jpeg'] as const
    const qualities = [0.85, 0.72, 0.58]

    for (const mime of mimeCandidates) {
        for (const q of qualities) {
            const url = canvas.toDataURL(mime, q)
            if (url.startsWith(`data:${mime}`) && estimateDataUrlBytes(url) <= MAX_IMAGE_BYTES) {
                return url
            }
        }
    }

    return null
}

/**
 * Validate, resize, and encode a batch of dropped/pasted/selected image files.
 */
export async function processImageFiles(
    files: File[],
    existingCount: number
): Promise<ImageBatchResult> {
    const remainingSlots = Math.max(0, MAX_COMPOSER_IMAGES - existingCount)
    const images: string[] = []
    let skippedNonImage = 0
    let limitReached = false
    let oversized = 0

    for (const file of files) {
        if (!isImageFile(file)) {
            skippedNonImage += 1
            continue
        }
        if (images.length >= remainingSlots) {
            limitReached = true
            break
        }
        try {
            const dataUrl = await compressImageToDataUrl(file)
            if (dataUrl) {
                images.push(dataUrl)
            } else {
                oversized += 1
            }
        } catch {
            skippedNonImage += 1
        }
    }

    return { images, skippedNonImage, limitReached, oversized }
}

/**
 * Extract File objects containing images from a ClipboardEvent's DataTransferItemList.
 */
export function extractClipboardImageFiles(items: DataTransferItemList | null | undefined): File[] {
    if (!items) return []
    const files: File[] = []
    for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.kind === 'file' && item.type.startsWith('image/')) {
            const file = item.getAsFile()
            if (file) files.push(file)
        }
    }
    return files
}
