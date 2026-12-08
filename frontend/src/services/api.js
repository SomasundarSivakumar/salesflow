import { createClient } from '@supabase/supabase-js'

const { VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_API_BASE_URL } = import.meta.env
export const supabase = VITE_SUPABASE_URL && VITE_SUPABASE_ANON_KEY
  ? createClient(VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY)
  : null

export async function api(path, { organization, method = 'GET', body, key, signal } = {}) {
  const { data } = await supabase.auth.getSession()
  const headers = new Headers()
  if (data.session) headers.set('Authorization', 'Bearer ' + data.session.access_token)
  if (organization) headers.set('X-Organization-ID', organization)
  if (key) headers.set('Idempotency-Key', key)
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch((VITE_API_BASE_URL || 'http://localhost:8000/api/v1') + path, {
    method, headers, signal, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json()
  if (!response.ok) {
    throw new Error(payload.error?.fields?.map(field => field.field + ' — ' + field.message).join(', ')
      || payload.error?.message || 'Request failed')
  }
  return payload
}

