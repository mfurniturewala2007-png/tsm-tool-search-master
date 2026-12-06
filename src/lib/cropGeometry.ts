import * as pdfjs from 'pdfjs-dist'

export interface NormRect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface ProductCandidate {
  productIndex: number
  title: string
  partNos: string[]
  textBox: NormRect
  cropBox: NormRect
  imageKind: 'crop' | 'page' | 'none'
}

interface PositionedText {
  str: string
  rect: NormRect
}

const MARGIN_Y = 0.06
const PADDING = 0.015
const TOUCH_TOL = 0.03

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function rectsOverlapOrTouch(a: NormRect, b: NormRect, tol = 0): boolean {
  return (
    a.x0 - tol <= b.x1 &&
    a.x1 + tol >= b.x0 &&
    a.y0 - tol <= b.y1 &&
    a.y1 + tol >= b.y0
  )
}

function unionRect(a: NormRect, b: NormRect): NormRect {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  }
}

function rectArea(r: NormRect): number {
  return Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0)
}

function multiplyMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

function pdfRectToNorm(
  x0Pdf: number,
  y0Pdf: number,
  x1Pdf: number,
  y1Pdf: number,
  pageWidth: number,
  pageHeight: number,
): NormRect {
  const minX = Math.min(x0Pdf, x1Pdf)
  const maxX = Math.max(x0Pdf, x1Pdf)
  const minY = Math.min(y0Pdf, y1Pdf)
  const maxY = Math.max(y0Pdf, y1Pdf)
  return {
    x0: clamp01(minX / pageWidth),
    y0: clamp01(1 - maxY / pageHeight),
    x1: clamp01(maxX / pageWidth),
    y1: clamp01(1 - minY / pageHeight),
  }
}

export async function extractImageRectsFromPage(
  page: pdfjs.PDFPageProxy,
  pageWidth: number,
  pageHeight: number,
): Promise<NormRect[]> {
  const opList = await page.getOperatorList()
  const OPS = pdfjs.OPS
  const rects: NormRect[] = []
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack: number[][] = []

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i]
    const args = opList.argsArray[i]

    if (fn === OPS.save) {
      stack.push([...ctm])
    } else if (fn === OPS.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      ctm = multiplyMatrix(ctm, args as number[])
    } else if (
      fn === OPS.paintImageXObject ||
      fn === OPS.paintInlineImageXObject ||
      fn === OPS.paintImageMaskXObject
    ) {
      // Unit square [0,1]x[0,1] transformed by CTM
      const corners = [
        [ctm[4], ctm[5]],
        [ctm[0] + ctm[4], ctm[1] + ctm[5]],
        [ctm[2] + ctm[4], ctm[3] + ctm[5]],
        [ctm[0] + ctm[2] + ctm[4], ctm[1] + ctm[3] + ctm[5]],
      ]
      const xs = corners.map((c) => c[0])
      const ys = corners.map((c) => c[1])
      const norm = pdfRectToNorm(
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
        pageWidth,
        pageHeight,
      )
      // Ignore tiny 1-2px decorative rules or full-page background fills
      const area = rectArea(norm)
      if (area > 0.002 && area < 0.85) {
        rects.push(norm)
      }
    }
  }

  return rects
}

const PART_TOKEN_RE = /\b[A-Za-z0-9][A-Za-z0-9\-./]{2,18}[A-Za-z0-9]\b/g

function groupTextIntoProducts(items: PositionedText[]): Array<{
  title: string
  partNos: string[]
  textBox: NormRect
}> {
  if (items.length === 0) return []

  // Sort top-to-bottom, left-to-right
  const sorted = [...items].sort((a, b) => {
    const dy = a.rect.y0 - b.rect.y0
    if (Math.abs(dy) > 0.012) return dy
    return a.rect.x0 - b.rect.x0
  })

  // Cluster into blocks separated by vertical gaps > 3.5% or large horizontal column splits
  const blocks: PositionedText[][] = []
  for (const item of sorted) {
    let placed = false
    for (let bIdx = blocks.length - 1; bIdx >= 0; bIdx--) {
      const block = blocks[bIdx]
      const last = block[block.length - 1]
      const blockBox = block.reduce((acc, it) => unionRect(acc, it.rect), block[0].rect)
      const verticalNear = item.rect.y0 - blockBox.y1 <= 0.032 && item.rect.y0 >= blockBox.y0 - 0.015
      const horizNear =
        Math.abs(item.rect.x0 - blockBox.x0) <= 0.22 ||
        rectsOverlapOrTouch(
          { ...blockBox, y0: 0, y1: 1 },
          { ...item.rect, y0: 0, y1: 1 },
          0.06,
        )
      if (verticalNear && horizNear && Math.abs(item.rect.y0 - last.rect.y0) <= 0.04) {
        block.push(item)
        placed = true
        break
      }
    }
    if (!placed) {
      blocks.push([item])
    }
  }

  const products: Array<{ title: string; partNos: string[]; textBox: NormRect }> = []
  for (const block of blocks) {
    const joined = block
      .map((b) => b.str.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (joined.length < 4) continue

    const textBox = block.reduce((acc, it) => unionRect(acc, it.rect), block[0].rect)
    const partMatches = joined.match(PART_TOKEN_RE) ?? []
    const partNos = Array.from(
      new Set(partMatches.filter((t) => /\d/.test(t) && !/^\d+$/.test(t))),
    )
    const title = joined.length > 90 ? `${joined.slice(0, 87).trim()}...` : joined
    products.push({ title, partNos, textBox })
  }

  return products
}

export async function computePageProductCrops(
  page: pdfjs.PDFPageProxy,
  renderScale = 2,
): Promise<ProductCandidate[]> {
  const viewport = page.getViewport({ scale: 1 })
  const pageWidth = viewport.width
  const pageHeight = viewport.height
  const renderW = pageWidth * renderScale
  const renderH = pageHeight * renderScale

  const textContent = await page.getTextContent()
  const positioned: PositionedText[] = []

  for (const rawItem of textContent.items) {
    const item = rawItem as {
      str?: string
      width?: number
      height?: number
      transform?: number[]
    }
    const str = item.str?.trim()
    if (!str || !Array.isArray(item.transform)) continue
    const x = item.transform[4]
    const y = item.transform[5]
    const w = Math.max(item.width ?? 4, 2)
    const h = Math.max(item.height || Math.abs(item.transform[3]) || 8, 6)
    const rect = pdfRectToNorm(x, y, x + w, y + h, pageWidth, pageHeight)
    if (rect.y0 >= MARGIN_Y && rect.y1 <= 1 - MARGIN_Y) {
      positioned.push({ str, rect })
    }
  }

  // Scanned page fallback: no text positions
  if (positioned.length === 0) {
    return [
      {
        productIndex: 0,
        title: 'Page preview',
        partNos: [],
        textBox: { x0: 0, y0: MARGIN_Y, x1: 1, y1: 1 - MARGIN_Y },
        cropBox: { x0: 0, y0: 0, x1: 1, y1: 1 },
        imageKind: 'page',
      },
    ]
  }

  const rawProducts = groupTextIntoProducts(positioned)
  if (rawProducts.length === 0) {
    return [
      {
        productIndex: 0,
        title: 'Page preview',
        partNos: [],
        textBox: { x0: 0, y0: MARGIN_Y, x1: 1, y1: 1 - MARGIN_Y },
        cropBox: { x0: 0, y0: 0, x1: 1, y1: 1 },
        imageKind: 'page',
      },
    ]
  }

  // Single-product page: crop = content area (page minus margins)
  if (rawProducts.length === 1) {
    return [
      {
        productIndex: 0,
        title: rawProducts[0].title,
        partNos: rawProducts[0].partNos,
        textBox: rawProducts[0].textBox,
        cropBox: { x0: 0, y0: MARGIN_Y, x1: 1, y1: 1 - MARGIN_Y },
        imageKind: 'crop',
      },
    ]
  }

  const imageRects = await extractImageRectsFromPage(page, pageWidth, pageHeight)

  return rawProducts.map((prod, idx) => {
    const otherBoxes = rawProducts.filter((_, j) => j !== idx).map((p) => p.textBox)
    let box: NormRect = { ...prod.textBox }
    let foundImage = false

    for (const img of imageRects) {
      const touches = rectsOverlapOrTouch(box, img, TOUCH_TOL)
      const aboveInColumn =
        img.y1 <= box.y0 &&
        box.y0 - img.y1 <= 0.28 &&
        img.x1 >= box.x0 - 0.05 &&
        img.x0 <= box.x1 + 0.05
      const besideInRow =
        img.y1 >= box.y0 - 0.04 &&
        img.y0 <= box.y1 + 0.04 &&
        (Math.abs(img.x1 - box.x0) <= 0.15 || Math.abs(box.x1 - img.x0) <= 0.15)

      if (touches || aboveInColumn || besideInRow) {
        const candidate = unionRect(box, img)
        const hitsOther = otherBoxes.some((ob) => rectsOverlapOrTouch(candidate, ob, 0))
        if (!hitsOther) {
          box = candidate
          foundImage = true
        }
      }
    }

    // Vector drawings fallback: extend upward and sideways up to 25% without entering other text boxes
    if (!foundImage) {
      let candY0 = Math.max(MARGIN_Y, box.y0 - 0.25)
      let candX0 = Math.max(0, box.x0 - 0.12)
      let candX1 = Math.min(1, box.x1 + 0.12)

      for (const ob of otherBoxes) {
        if (ob.x1 > candX0 && ob.x0 < candX1 && ob.y1 <= box.y0 && ob.y1 > candY0) {
          candY0 = Math.max(candY0, ob.y1 + 0.005)
        }
        if (ob.y1 > candY0 && ob.y0 < box.y1) {
          if (ob.x1 <= box.x0 && ob.x1 > candX0) candX0 = Math.max(candX0, ob.x1 + 0.005)
          if (ob.x0 >= box.x1 && ob.x0 < candX1) candX1 = Math.min(candX1, ob.x0 - 0.005)
        }
      }

      box = { x0: candX0, y0: candY0, x1: candX1, y1: box.y1 }
    }

    // Clamp to page minus 6% margins and add 1.5% padding
    box = {
      x0: clamp01(box.x0 - PADDING),
      y0: Math.max(MARGIN_Y, box.y0 - PADDING),
      x1: clamp01(box.x1 + PADDING),
      y1: Math.min(1 - MARGIN_Y, box.y1 + PADDING),
    }

    // Prevent overlap with any other product's text box after padding
    for (const ob of otherBoxes) {
      if (rectsOverlapOrTouch(box, ob, 0)) {
        if (ob.y1 <= prod.textBox.y0) {
          box.y0 = Math.max(box.y0, ob.y1 + 0.002)
        } else if (ob.y0 >= prod.textBox.y1) {
          box.y1 = Math.min(box.y1, ob.y0 - 0.002)
        }
      }
    }

    const pxW = (box.x1 - box.x0) * renderW
    const pxH = (box.y1 - box.y0) * renderH
    const area = rectArea(box)

    if (pxW < 48 || pxH < 48 || area > 0.6) {
      return {
        productIndex: idx,
        title: prod.title,
        partNos: prod.partNos,
        textBox: prod.textBox,
        cropBox: { x0: 0, y0: 0, x1: 1, y1: 1 },
        imageKind: 'page' as const,
      }
    }

    return {
      productIndex: idx,
      title: prod.title,
      partNos: prod.partNos,
      textBox: prod.textBox,
      cropBox: box,
      imageKind: 'crop' as const,
    }
  })
}
