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

      case 'get_catalog_download_url': {
        const filePath = String(body.file_path ?? '')
        const { data, error } = await supabase.storage
          .from('catalogs')
          .createSignedUrl(filePath, 3600)
        if (error || !data?.signedUrl) {
          throw new Error(error?.message ?? 'Failed to create download URL')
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
