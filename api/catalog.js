import { validateCatalogConfig } from '../shared/validation.js'
import {
  getClientIp,
  guardMutationRequest,
  logSecurityEvent,
  readJsonBody,
  requireAdmin,
  sendBodyParseError,
  setNoStoreHeaders,
} from './_lib/auth.js'
import { isSupabaseConfigured, supabaseFetch } from './_lib/supabase.js'

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '32kb',
    },
  },
}

export default async function handler(req, res) {
  setNoStoreHeaders(res)

  if (req.method !== 'GET' && req.method !== 'PUT') {
    res.setHeader('Allow', 'GET, PUT')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  // PUBLIC: Read live order builder catalog configuration
  if (req.method === 'GET') {
    if (!isSupabaseConfigured()) {
      console.error('[catalog] Supabase environment variables are missing')
      return res.status(503).json({ error: 'Service temporarily unavailable.' })
    }

    try {
      const rows = await supabaseFetch('catalog_config', {
        method: 'GET',
        query: 'select=config&id=eq.default&limit=1',
      })
      const configData = Array.isArray(rows) && rows[0]?.config ? rows[0].config : null
      return res.status(200).json({ config: configData })
    } catch (err) {
      console.error('[catalog] Load failed:', err?.message || 'error')
      return res.status(500).json({ error: 'An internal error occurred.' })
    }
  }

  // ADMIN-ONLY: Update catalog configuration
  const auth = await requireAdmin(req)
  if (!auth.ok) {
    return res.status(auth.status).json({ error: auth.error })
  }

  if (!guardMutationRequest(req, res, { requireJson: true })) return

  let body
  try {
    body = await readJsonBody(req, { maxBytes: 32768 })
  } catch (err) {
    return sendBodyParseError(res, err)
  }

  const rawConfig = Object.hasOwn(body, 'config') ? body.config : body
  const validated = validateCatalogConfig(rawConfig)
  if (!validated.ok) {
    return res.status(400).json({ error: validated.error || 'Invalid catalog configuration payload.' })
  }

  if (!isSupabaseConfigured()) {
    console.error('[catalog] Supabase environment variables are missing')
    return res.status(503).json({ error: 'Service temporarily unavailable.' })
  }

  try {
    await supabaseFetch('catalog_config', {
      method: 'POST',
      body: { id: 'default', config: validated.config },
      prefer: 'resolution=merge-duplicates,return=representation',
    })
    logSecurityEvent('catalog.update', { ip: getClientIp(req) })
    return res.status(200).json({ config: validated.config })
  } catch (err) {
    console.error('[catalog] Save failed:', err?.message || 'error')
    return res.status(500).json({ error: 'An internal error occurred.' })
  }
}
