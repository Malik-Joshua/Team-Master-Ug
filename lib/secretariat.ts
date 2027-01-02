import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

// Who may use the Secretariat modules. The secretariat role owns them; admins
// (club executive / chairman) have oversight access too.
export const SECRETARIAT_ROLES = ['secretariat', 'admin']

export function serviceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

// PostgREST reports a missing table as PGRST205 / "schema cache"; raw Postgres
// as 42P01. A Secretariat table missing means migration 082 hasn't run yet.
export function isMissingTable(err: any): boolean {
  if (!err) return false
  return err.code === '42P01' || err.code === 'PGRST205' ||
    /schema cache|could not find the table|does not exist/i.test(err.message || '')
}

export function migrationNeededResponse() {
  return NextResponse.json(
    { error: 'Run migration 082_secretariat.sql first.', migrationRequired: true },
    { status: 503 },
  )
}

export interface SecretariatCtx {
  authUser: { id: string }
  role: string
  name: string
  admin: ReturnType<typeof serviceClient>
}

/**
 * Gate a Secretariat API route. Returns either an error `NextResponse` or the
 * context (authed user, their role/name, and a service-role client). Default
 * allowed roles are SECRETARIAT_ROLES; pass a narrower list to restrict.
 */
export async function requireSecretariat(
  roles: string[] = SECRETARIAT_ROLES,
): Promise<NextResponse | SecretariatCtx> {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

  const { data: profile } = await supabase
    .from('user_profiles').select('role, name').eq('user_id', user.id).single()
  const role = profile?.role || ''
  if (!roles.includes(role)) {
    return NextResponse.json({ error: 'Secretariat access required' }, { status: 403 })
  }

  const admin = serviceClient()
  if (!admin) return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })

  return { authUser: { id: user.id }, role, name: profile?.name || 'Secretariat', admin }
}

/**
 * Record an administrative action in the audit trail. Never throws — an audit
 * failure must not block the operation it records.
 */
export async function logAudit(
  admin: ReturnType<typeof serviceClient>,
  entry: {
    actor_user_id: string
    actor_name: string
    action: 'create' | 'edit' | 'approve' | 'reject' | 'archive' | 'delete' | 'status'
    entity_type: string
    entity_id?: string | null
    entity_label?: string | null
    detail?: string | null
  },
): Promise<void> {
  if (!admin) return
  try {
    await admin.from('club_audit_log').insert({
      actor_user_id: entry.actor_user_id,
      actor_name: entry.actor_name,
      action: entry.action,
      entity_type: entry.entity_type,
      entity_id: entry.entity_id ?? null,
      entity_label: entry.entity_label ?? null,
      detail: entry.detail ?? null,
    })
  } catch (e) {
    console.error('[audit] failed to record', entry.action, entry.entity_type, e)
  }
}
