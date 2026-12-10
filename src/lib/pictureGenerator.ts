import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { adminFetch } from './adminAuth'
import { computePageProductCrops, type NormRect } from './cropGeometry'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const PAGES_PER_BATCH = 5
const MAX_PARALLEL_UPLOADS = 3

function canvasToBlob(canvas: HTMLCanvasElement): Promise<{ blob: Blob; ext: 'webp' | 'jpg' }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve({ blob: webpBlob, ext: 'webp' })
          return
        }
        canvas.toBlob(
          (jpgBlob) => {
            if (!jpgBlob) {
              reject(new Error('Failed to encode product image'))
              return
            }
            resolve({ blob: jpgBlob, ext: 'jpg' })
          },
          'image/jpeg',
          0.82,
        )
      },
      'image/webp',
      0.8,
    )
  })
}

async function cropCanvasToBlob(
  pageCanvas: HTMLCanvasElement,
  box: NormRect,
  isPageFallback: boolean,
): Promise<{ blob: Blob; ext: 'webp' | 'jpg' }> {
  const srcX = isPageFallback ? 0 : Math.max(0, Math.floor(box.x0 * pageCanvas.width))
  const srcY = isPageFallback ? 0 : Math.max(0, Math.floor(box.y0 * pageCanvas.height))
  const srcW = isPageFallback
    ? pageCanvas.width
    : Math.max(1, Math.min(pageCanvas.width - srcX, Math.ceil((box.x1 - box.x0) * pageCanvas.width)))
  const srcH = isPageFallback
    ? pageCanvas.height
    : Math.max(1, Math.min(pageCanvas.height - srcY, Math.ceil((box.y1 - box.y0) * pageCanvas.height)))

  // Page-thumbnail fallback: 320px wide; product crop: longest side max 320px
  const scale = isPageFallback
    ? Math.min(1, 320 / srcW)
    : Math.min(1, 320 / Math.max(srcW, srcH))
  const dstW = Math.max(1, Math.round(srcW * scale))
  const dstH = Math.max(1, Math.round(srcH * scale))

  const out = document.createElement('canvas')
  out.width = dstW
  out.height = dstH
  const ctx = out.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, dstW, dstH)
  ctx.drawImage(pageCanvas, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH)

  try {
    return await canvasToBlob(out)
  } finally {
    out.width = 0
    out.height = 0
  }
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number,
): Promise<T[]> {
  const results: T[] = []
  let idx = 0
  async function worker() {
    while (idx < tasks.length) {
      const current = idx++
      results[current] = await tasks[current]()
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()),
  )
  return results
}

export async function generatePicturesForCatalog(
  catalogId: string,
  filePath: string,
  startFromPage: number,
  onProgress: (pagesDone: number, totalPages: number) => void,
): Promise<void> {
  const [{ signedUrl }, { existingKeys }] = await Promise.all([
    adminFetch<{ signedUrl: string }>('get_catalog_download_url', { file_path: filePath }),
    adminFetch<{ existingKeys: string[] }>('get_catalog_picture_state', { catalog_id: catalogId }),
  ])

  const existingSet = new Set(existingKeys)
  const doc = await pdfjs.getDocument({ url: signedUrl }).promise
  const totalPages = doc.numPages
  let currentPage = Math.max(1, startFromPage + 1)

  try {
    while (currentPage <= totalPages) {
      const batchEnd = Math.min(currentPage + PAGES_PER_BATCH - 1, totalPages)
      const pendingUploads: Array<{
        productId: string
        page: number
        productIndex: number
        title: string
        partNos: string[]
        bbox: NormRect
        imageKind: 'crop' | 'page' | 'none'
        storagePath: string
        blob: Blob
        contentType: string
      }> = []

      for (let pNum = currentPage; pNum <= batchEnd; pNum++) {
        const page = await doc.getPage(pNum)
        const candidates = await computePageProductCrops(page, 2)
        const needRender = candidates.some((c) => !existingSet.has(`${pNum}:${c.productIndex}`))

        let pageCanvas: HTMLCanvasElement | null = null
        try {
          if (needRender) {
            const viewport = page.getViewport({ scale: 2 })
            pageCanvas = document.createElement('canvas')
            pageCanvas.width = Math.ceil(viewport.width)
            pageCanvas.height = Math.ceil(viewport.height)
            const ctx = pageCanvas.getContext('2d')
            if (!ctx) throw new Error('Canvas 2D context unavailable')
            ctx.fillStyle = '#FFFFFF'
            ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height)
            await page.render({ canvasContext: ctx, viewport }).promise

            for (const c of candidates) {
              if (existingSet.has(`${pNum}:${c.productIndex}`)) continue
              const productId = crypto.randomUUID()
              const { blob, ext } = await cropCanvasToBlob(
                pageCanvas,
                c.cropBox,
                c.imageKind === 'page',
              )
              pendingUploads.push({
                productId,
                page: pNum,
                productIndex: c.productIndex,
                title: c.title,
                partNos: c.partNos,
                bbox: c.cropBox,
                imageKind: c.imageKind,
                storagePath: `${catalogId}/${productId}.${ext}`,
                blob,
                contentType: ext === 'webp' ? 'image/webp' : 'image/jpeg',
              })
            }
          }
        } finally {
          if (pageCanvas) {
            pageCanvas.width = 0
            pageCanvas.height = 0
            pageCanvas = null
          }
          page.cleanup()
        }
      }

      if (pendingUploads.length > 0) {
        const { urls } = await adminFetch<{ urls: Record<string, string> }>(
          'create_product_image_upload_urls',
          { paths: pendingUploads.map((u) => u.storagePath) },
        )

        await runWithConcurrency(
          pendingUploads.map((item) => async () => {
            const uploadUrl = urls[item.storagePath]
            const resp = await fetch(uploadUrl, {
              method: 'PUT',
              headers: { 'Content-Type': item.contentType },
              body: item.blob,
            })
            if (!resp.ok) {
              throw new Error(`Image upload failed (${resp.status})`)
            }
          }),
          MAX_PARALLEL_UPLOADS,
        )
      }

      await adminFetch('save_product_batch', {
        catalog_id: catalogId,
        pages_done: batchEnd,
        total_pages: totalPages,
        products: pendingUploads.map((u) => ({
          id: u.productId,
          catalog_id: catalogId,
          page: u.page,
          product_index: u.productIndex,
          title: u.title,
          part_nos: u.partNos,
          bbox_x0: u.bbox.x0,
          bbox_y0: u.bbox.y0,
          bbox_x1: u.bbox.x1,
          bbox_y1: u.bbox.y1,
          image_path: u.storagePath,
          image_kind: u.imageKind,
        })),
      })

      onProgress(batchEnd, totalPages)
      currentPage = batchEnd + 1
    }
  } finally {
    await doc.destroy()
  }
}
