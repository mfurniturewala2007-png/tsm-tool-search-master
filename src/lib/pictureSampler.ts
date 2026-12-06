import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { computePageProductCrops, type NormRect, type ProductCandidate } from './cropGeometry'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export interface SamplePicture {
  page: number
  category: string
  title: string
  imageKind: 'crop' | 'page' | 'none'
  bbox: NormRect
  dataUrl: string
}

export function renderCropToDataUrl(
  pageCanvas: HTMLCanvasElement,
  box: NormRect,
  maxSide = 320,
): string {
  const srcX = Math.max(0, Math.floor(box.x0 * pageCanvas.width))
  const srcY = Math.max(0, Math.floor(box.y0 * pageCanvas.height))
  const srcW = Math.max(1, Math.min(pageCanvas.width - srcX, Math.ceil((box.x1 - box.x0) * pageCanvas.width)))
  const srcH = Math.max(1, Math.min(pageCanvas.height - srcY, Math.ceil((box.y1 - box.y0) * pageCanvas.height)))

  const scale = Math.min(1, maxSide / Math.max(srcW, srcH))
  const dstW = Math.max(1, Math.round(srcW * scale))
  const dstH = Math.max(1, Math.round(srcH * scale))

  const out = document.createElement('canvas')
  out.width = dstW
  out.height = dstH
  const ctx = out.getContext('2d')
  if (!ctx) return ''

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, dstW, dstH)
  ctx.drawImage(pageCanvas, srcX, srcY, srcW, srcH, 0, 0, dstW, dstH)

  const webp = out.toDataURL('image/webp', 0.8)
  const result = webp.startsWith('data:image/webp') ? webp : out.toDataURL('image/jpeg', 0.82)
  out.width = 0
  out.height = 0
  return result
}

async function renderPageToCanvas(
  page: pdfjs.PDFPageProxy,
  scale = 2,
): Promise<HTMLCanvasElement> {
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport }).promise
  return canvas
}

export async function generateSampleContactSheet(
  pdfUrl: string,
  emptyPageNumbers: number[],
  onProgress?: (msg: string) => void,
): Promise<SamplePicture[]> {
  onProgress?.('Loading PDF...')
  const doc = await pdfjs.getDocument({ url: pdfUrl }).promise
  const totalPages = doc.numPages

  // Pick up to 16 candidate pages spread across the catalog (skipping cover p.1-3 when possible)
  const candidatePages = new Set<number>()
  if (emptyPageNumbers.length > 0) {
    candidatePages.add(emptyPageNumbers[0])
  }
  const start = totalPages > 10 ? 5 : 1
  const step = Math.max(1, Math.floor((totalPages - start) / 14))
  for (let p = start; p <= totalPages && candidatePages.size < 16; p += step) {
    candidatePages.add(p)
  }

  let scannedPicked: { page: number; prod: ProductCandidate } | null = null
  let fewPicked: { page: number; prod: ProductCandidate } | null = null
  let crowdedPicked: { page: number; prod: ProductCandidate } | null = null
  let tablePicked: { page: number; prod: ProductCandidate } | null = null
  const extras: Array<{ page: number; category: string; prod: ProductCandidate }> = []

  const pageList = Array.from(candidatePages).sort((a, b) => a - b)
  for (let i = 0; i < pageList.length; i++) {
    const pNum = pageList[i]
    onProgress?.(`Analyzing page ${pNum} (${i + 1}/${pageList.length})...`)
    const page = await doc.getPage(pNum)
    const prods = await computePageProductCrops(page, 2)

    const isScanned = prods.length === 1 && prods[0].imageKind === 'page' && prods[0].title === 'Page preview'
    const isTableLike = prods.some((p) => p.partNos.length >= 3 || /\d+\s*mm/i.test(p.title))

    if (isScanned && !scannedPicked) {
      scannedPicked = { page: pNum, prod: prods[0] }
    } else if (prods.length >= 6 && !crowdedPicked) {
      crowdedPicked = { page: pNum, prod: prods[Math.floor(prods.length / 2)] }
    } else if (isTableLike && !tablePicked) {
      const match = prods.find((p) => p.partNos.length >= 1) ?? prods[0]
      tablePicked = { page: pNum, prod: match }
    } else if (prods.length >= 1 && prods.length <= 3 && !isScanned && !fewPicked) {
      fewPicked = { page: pNum, prod: prods[0] }
    } else if (prods.length > 0) {
      const pick = prods[Math.floor(Math.random() * prods.length)]
      extras.push({ page: pNum, category: 'Sample', prod: pick })
    }

    page.cleanup()
  }

  const chosen: Array<{ page: number; category: string; prod: ProductCandidate }> = []
  if (crowdedPicked) chosen.push({ ...crowdedPicked, category: 'Crowded page' })
  if (tablePicked) chosen.push({ ...tablePicked, category: 'Size-table page' })
  if (fewPicked) chosen.push({ ...fewPicked, category: 'Few-products page' })
  if (scannedPicked) chosen.push({ ...scannedPicked, category: 'Scanned page' })

  for (const ex of extras) {
    if (chosen.length >= 10) break
    if (!chosen.some((c) => c.page === ex.page && c.prod.productIndex === ex.prod.productIndex)) {
      chosen.push(ex)
    }
  }

  const samples: SamplePicture[] = []
  const byPage = new Map<number, Array<{ category: string; prod: ProductCandidate }>>()
  for (const item of chosen.slice(0, 10)) {
    const arr = byPage.get(item.page) ?? []
    arr.push({ category: item.category, prod: item.prod })
    byPage.set(item.page, arr)
  }

  for (const [pNum, items] of byPage.entries()) {
    onProgress?.(`Rendering page ${pNum}...`)
    const page = await doc.getPage(pNum)
    const canvas = await renderPageToCanvas(page, 2)
    for (const item of items) {
      const dataUrl = renderCropToDataUrl(canvas, item.prod.cropBox, 320)
      samples.push({
        page: pNum,
        category: item.category,
        title: item.prod.title,
        imageKind: item.prod.imageKind,
        bbox: item.prod.cropBox,
        dataUrl,
      })
    }
    canvas.width = 0
    canvas.height = 0
    page.cleanup()
  }

  await doc.destroy()
  return samples
}
