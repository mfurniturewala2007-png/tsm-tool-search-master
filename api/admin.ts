import type { IncomingMessage, ServerResponse } from 'node:http'
import { getSupabaseAdmin, requireAdmin } from './_lib/supabaseAdmin.js'

interface ApiRequest extends IncomingMessage {
  body?: unknown
}

interface ApiResponse extends ServerResponse {
  status: (code: number) => ApiResponse
  json: (data: unknown) => void
}

async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  return JSON.parse(raw) as Record<string, unknown>
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }

  try {
    await requireAdmin(req.headers.authorization)
    const body = await readJsonBody(req)
    const action = typeof body.action === 'string' ? body.action : ''
    const supabase = getSupabaseAdmin()

    switch (action) {
      case 'list_brands': {
        const { data, error } = await supabase
          .from('brands')
          .select('id, name, part_regex, created_at, catalogs(count)')
          .order('name', { ascending: true })
        if (error) throw new Error(error.message)
        res.status(200).json({ brands: data ?? [] })
        return
      }

      case 'add_brand': {
        const name = String(body.name ?? '').trim()
        const part_regex = typeof body.part_regex === 'string' && body.part_regex.trim() ? body.part_regex.trim() : null
        const { data, error } = await supabase
          .from('brands')
          .insert({ name, part_regex })
          .select('id, name, part_regex, created_at')
          .single()
        if (error) throw new Error(error.message)
        res.status(200).json({ brand: data })
        return
      }

      case 'update_brand': {
        const id = String(body.id ?? '')
        const name = String(body.name ?? '').trim()
        const part_regex = typeof body.part_regex === 'string' && body.part_regex.trim() ? body.part_regex.trim() : null
        const { error } = await supabase
          .from('brands')
          .update({ name, part_regex })
          .eq('id', id)
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'delete_brand': {
        const id = String(body.id ?? '')
        const { error } = await supabase.from('brands').delete().eq('id', id)
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'list_catalogs': {
        const [catRes, brandRes] = await Promise.all([
          supabase.from('catalogs').select('*, brands(name)').order('created_at', { ascending: false }),
          supabase.from('brands').select('id, name, part_regex, created_at').order('name'),
        ])
        if (catRes.error) throw new Error(catRes.error.message)
        if (brandRes.error) throw new Error(brandRes.error.message)
        res.status(200).json({
          catalogs: catRes.data ?? [],
          brands: brandRes.data ?? [],
        })
        return
      }

      case 'create_upload_url': {
        const filePath = String(body.file_path ?? '')
        const upsert = Boolean(body.upsert)
        const { data, error } = await supabase.storage
          .from('catalogs')
          .createSignedUploadUrl(filePath, { upsert })
        if (error || !data?.signedUrl) {
          throw new Error(error?.message ?? 'Failed to create upload URL')
        }
        res.status(200).json({ signedUrl: data.signedUrl })
        return
      }

      case 'create_catalog': {
        const { error } = await supabase.from('catalogs').insert({
          id: body.id,
          brand_id: body.brand_id,
          name: body.name,
          year: body.year ?? null,
          file_path: body.file_path,
          status: 'queued',
        })
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'toggle_catalog_active': {
        const { error } = await supabase
          .from('catalogs')
          .update({ is_active: Boolean(body.is_active) })
          .eq('id', String(body.id ?? ''))
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'reset_catalog_reindex': {
        const id = String(body.id ?? '')
        await supabase.from('chunks').delete().eq('catalog_id', id)
        const { error } = await supabase
          .from('catalogs')
          .update({
            pages_done: 0,
            empty_pages: 0,
            empty_page_numbers: [],
            status: 'queued',
            error_message: null,
          })
          .eq('id', id)
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'delete_catalog': {
        const id = String(body.id ?? '')
        const filePath = String(body.file_path ?? '')
        if (filePath) {
          await supabase.storage.from('catalogs').remove([filePath])
        }
        const { error } = await supabase.from('catalogs').delete().eq('id', id)
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'list_price_lists': {
        const [listRes, brandRes] = await Promise.all([
          supabase
            .from('price_lists')
            .select('id, brand_id, name, file_type, row_count, created_at, brands(name)')
            .order('created_at', { ascending: false }),
          supabase.from('brands').select('id, name').order('name', { ascending: true }),
        ])
        if (listRes.error) throw new Error(listRes.error.message)
        if (brandRes.error) throw new Error(brandRes.error.message)
        res.status(200).json({
          price_lists: listRes.data ?? [],
          brands: brandRes.data ?? [],
        })
        return
      }

      case 'create_price_list': {
        const brandId = String(body.brand_id ?? '')
        const name = String(body.name ?? '').trim()
        const fileType = String(body.file_type ?? 'excel')
        const rowCount = Number(body.row_count ?? 0)
        if (!brandId || !name) {
          throw new Error('Brand and price list name are required.')
        }
        const { data: listRow, error: listErr } = await supabase
          .from('price_lists')
          .insert({
            brand_id: brandId,
            name,
            file_type: fileType,
            row_count: rowCount,
          })
          .select('id')
          .single()
        if (listErr || !listRow) {
          throw new Error(listErr?.message ?? 'Failed to create price list record')
        }
        res.status(200).json({ price_list_id: listRow.id })
        return
      }

      case 'import_price_batch': {
        const priceListId = String(body.price_list_id ?? '')
        const brandId = String(body.brand_id ?? '')
        const name = String(body.name ?? '').trim()
        const currency = String(body.currency ?? 'INR')
        const rawRows = Array.isArray(body.rows)
          ? (body.rows as Array<{
              part_no: string
              description?: string | null
              mrp?: number | null
              discount_pct?: number | null
              dealer_price?: number | null
            }>)
          : []

        if (!priceListId || !brandId || !name) {
          throw new Error('price_list_id, brand_id, and name are required.')
        }

        const deduped = new Map<
          string,
          {
            brand_id: string
            part_no: string
            part_no_norm: string
            description: string | null
            mrp: number | null
            discount_pct: number | null
            dealer_price: number | null
            currency: string
            source_file: string
            price_list_id: string
            updated_at: string
          }
        >()
        const nowIso = new Date().toISOString()

        for (const r of rawRows) {
          const partNo = String(r.part_no ?? '').trim()
          const norm = partNo.toUpperCase().replace(/[\s\-._]+/g, '')
          if (!partNo || norm.length < 2) continue
          deduped.set(norm, {
            brand_id: brandId,
            part_no: partNo,
            part_no_norm: norm,
            description: r.description ? String(r.description).trim() : null,
            mrp: typeof r.mrp === 'number' ? r.mrp : null,
            discount_pct: typeof r.discount_pct === 'number' ? r.discount_pct : null,
            dealer_price: typeof r.dealer_price === 'number' ? r.dealer_price : null,
            currency,
            source_file: name,
            price_list_id: priceListId,
            updated_at: nowIso,
          })
        }

        const batchRows = Array.from(deduped.values())
        const chunkSize = 500
        for (let i = 0; i < batchRows.length; i += chunkSize) {
          const slice = batchRows.slice(i, i + chunkSize)
          const { error: upsertErr } = await supabase
            .from('prices')
            .upsert(slice, { onConflict: 'brand_id,part_no_norm' })
          if (upsertErr) throw new Error(upsertErr.message)
        }

        res.status(200).json({ ok: true, imported: batchRows.length })
        return
      }

      case 'import_price_list': {
        const brandId = String(body.brand_id ?? '')
        const name = String(body.name ?? '').trim()
        const fileType = String(body.file_type ?? 'excel')
        const currency = String(body.currency ?? 'INR')
        const rawRows = Array.isArray(body.rows)
          ? (body.rows as Array<{
              part_no: string
              description?: string | null
              mrp?: number | null
              discount_pct?: number | null
              dealer_price?: number | null
            }>)
          : []

        if (!brandId || !name || rawRows.length === 0) {
          throw new Error('Brand, price list name, and at least one price row are required.')
        }

        const deduped = new Map<
          string,
          {
            brand_id: string
            part_no: string
            part_no_norm: string
            description: string | null
            mrp: number | null
            discount_pct: number | null
            dealer_price: number | null
            currency: string
            source_file: string
          }
        >()

        for (const r of rawRows) {
          const partNo = String(r.part_no ?? '').trim()
          const norm = partNo.toUpperCase().replace(/[\s\-._]+/g, '')
          if (!partNo || norm.length < 2) continue
          deduped.set(norm, {
            brand_id: brandId,
            part_no: partNo,
            part_no_norm: norm,
            description: r.description ? String(r.description).trim() : null,
            mrp: typeof r.mrp === 'number' ? r.mrp : null,
            discount_pct: typeof r.discount_pct === 'number' ? r.discount_pct : null,
            dealer_price: typeof r.dealer_price === 'number' ? r.dealer_price : null,
            currency,
            source_file: name,
          })
        }

        const finalRows = Array.from(deduped.values())
        if (finalRows.length === 0) {
          throw new Error('No valid part numbers with prices found.')
        }

        const { data: listRow, error: listErr } = await supabase
          .from('price_lists')
          .insert({
            brand_id: brandId,
            name,
            file_type: fileType,
            row_count: finalRows.length,
          })
          .select('id')
          .single()

        if (listErr || !listRow) {
          throw new Error(listErr?.message ?? 'Failed to create price list record')
        }

        const rowsWithListId = finalRows.map((r) => ({
          ...r,
          price_list_id: listRow.id,
          updated_at: new Date().toISOString(),
        }))

        const chunkSize = 500
        for (let i = 0; i < rowsWithListId.length; i += chunkSize) {
          const slice = rowsWithListId.slice(i, i + chunkSize)
          const { error: upsertErr } = await supabase
            .from('prices')
            .upsert(slice, { onConflict: 'brand_id,part_no_norm' })
          if (upsertErr) throw new Error(upsertErr.message)
        }

        res.status(200).json({ ok: true, imported: rowsWithListId.length })
        return
      }

      case 'delete_price_list': {
        const id = String(body.id ?? '')
        const { error } = await supabase.from('price_lists').delete().eq('id', id)
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'list_synonyms': {
        const { data, error } = await supabase
          .from('synonyms')
          .select('id, canonical, aliases')
          .order('canonical', { ascending: true })
        if (error) throw new Error(error.message)
        res.status(200).json({ synonyms: data ?? [] })
        return
      }

      case 'add_synonym': {
        const { error } = await supabase.from('synonyms').insert({
          canonical: body.canonical,
          aliases: body.aliases ?? [],
        })
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'update_synonym': {
        const { error } = await supabase
          .from('synonyms')
          .update({ canonical: body.canonical, aliases: body.aliases ?? [] })
          .eq('id', String(body.id ?? ''))
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      case 'delete_synonym': {
        const { error } = await supabase
          .from('synonyms')
          .delete()
          .eq('id', String(body.id ?? ''))
        if (error) throw new Error(error.message)
        res.status(200).json({ ok: true })
        return
      }

      default:
        res.status(400).json({ error: `Unknown action: ${action}` })
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Admin API error'
    const status = message.startsWith('Unauthorized') ? 401 : 500
    res.status(status).json({ error: message })
  }
}
