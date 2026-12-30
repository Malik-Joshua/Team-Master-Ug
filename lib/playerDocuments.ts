// Shared helpers for player registration documents (requirement 4).
//
// Access model (locked with the client):
//   - a player may upload + view + delete (while pending) their OWN documents
//   - data_admin + admin may upload for anyone, view all, delete, and verify
//   - coaches / everyone else: no access (ID docs are sensitive PII)
//   - data_admin + admin verify/reject (client extended this to admin 2026-12-26)
//
// All DB + storage access goes through the service-role client after one of
// these checks; the table + bucket are otherwise locked (RLS, private bucket).

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const DOCUMENT_BUCKET = 'player-documents'

export const DOC_TYPES = ['national_id', 'passport', 'passport_photo', 'proof_of_address', 'consent_form'] as const
export type DocType = (typeof DOC_TYPES)[number]

export const DOC_TYPE_LABELS: Record<DocType, string> = {
  national_id: 'National ID',
  passport: 'Passport',
  passport_photo: 'Passport photo',
  proof_of_address: 'Proof of address',
  consent_form: 'Signed consent form',
}

export const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf',
])
export const MAX_DOC_BYTES = 10 * 1024 * 1024 // 10 MB

const VIEW_ALL_ROLES = ['data_admin', 'admin']
const VERIFY_ROLES = ['data_admin', 'admin']

export interface DocAuth {
  authUser: { id: string }
  // Untyped: player_documents isn't in the generated DB types, so a typed
  // client would infer `never` for its rows. Service-role, access pre-checked.
  admin: any
  role: string
}

function serviceClient(): any {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

/** Authenticate + resolve the caller's role and a service-role client. */
export async function authDocUser(): Promise<DocAuth | { error: NextResponse }> {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  const admin = serviceClient()
  if (!admin) return { error: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  return { authUser: { id: authUser.id }, admin, role: profile?.role || 'player' }
}

/** Can this caller see/act on documents belonging to `playerId`? */
export function canAccessPlayer(a: DocAuth, playerId: string): boolean {
  if (VIEW_ALL_ROLES.includes(a.role)) return true
  return a.authUser.id === playerId // a player: only their own
}

/** Can this caller verify/reject? (data_admin only) */
export function canVerify(a: DocAuth): boolean {
  return VERIFY_ROLES.includes(a.role)
}

/** True when the error means migration 072 hasn't been run yet. */
export function isMissingDocTable(e: any): boolean {
  if (!e) return false
  const msg = (e.message || '').toLowerCase()
  return e.code === '42P01' || e.code === 'PGRST205' ||
    (msg.includes('player_documents') && (msg.includes('does not exist') || msg.includes('could not find')))
}
