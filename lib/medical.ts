// Shared helpers for player medical info + consents (requirement 5).
//
// Both tables are RLS-locked with no policies; every access goes through the
// service-role client AFTER these checks. See migration 074.
//
// Access model (locked with the client):
//   medical VIEW full:  player (own) + physio + admin + data_admin
//   medical VIEW flags: coaches (allergies + chronic_conditions only)
//   medical EDIT:       player (own) + physio
//   consents:           electronic accept + optional signed upload; minors
//                       (under 18) consented by a guardian.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const CONSENT_TYPES = [
  'medical_treatment', 'code_of_conduct', 'photography', 'data_protection', 'travel',
] as const
export type ConsentType = (typeof CONSENT_TYPES)[number]

export const CONSENT_LABELS: Record<ConsentType, string> = {
  medical_treatment: 'Medical treatment consent',
  code_of_conduct: 'Code of conduct',
  photography: 'Photography / media consent',
  data_protection: 'Data protection & privacy',
  travel: 'Club travel & transport',
}

export const CONSENT_DESCRIPTIONS: Record<ConsentType, string> = {
  medical_treatment: 'Consent to emergency medical treatment if needed during club activities.',
  code_of_conduct: 'Agreement to abide by the club code of conduct.',
  photography: 'Consent to use photos and video for club communications and media.',
  data_protection: 'Consent to the club storing and processing personal data to run the team.',
  travel: 'Consent to travel with the club to matches, tournaments and training.',
}

// The current consent text version. Bump when the wording materially changes
// so a re-acceptance is recorded against the new version.
export const CONSENT_VERSION = '1.0'

// Fields on player_medical that coaches may see (on-field safety only).
export const SAFETY_FIELDS = ['allergies', 'chronic_conditions'] as const

const FULL_VIEW_ROLES = ['physio', 'admin', 'data_admin']
const EDIT_ROLES = ['physio'] // plus the player themselves (own record)
const SAFETY_VIEW_ROLES = ['coach', 'asst_coach']

export interface MedAuth {
  authUser: { id: string }
  admin: any // service-role client; new tables aren't in generated DB types
  role: string
}

export async function authMedicalUser(): Promise<MedAuth | { error: NextResponse }> {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) {
    return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  }
  const { data: profile } = await supabase
    .from('user_profiles').select('role').eq('user_id', authUser.id).single()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    return { error: NextResponse.json({ error: 'Server configuration error' }, { status: 500 }) }
  }
  const admin: any = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  return { authUser: { id: authUser.id }, admin, role: profile?.role || 'player' }
}

export function isOwn(a: MedAuth, playerId: string): boolean {
  return a.authUser.id === playerId
}
export function canViewFullMedical(a: MedAuth, playerId: string): boolean {
  return isOwn(a, playerId) || FULL_VIEW_ROLES.includes(a.role)
}
export function canViewSafetyFlags(a: MedAuth): boolean {
  return SAFETY_VIEW_ROLES.includes(a.role)
}
export function canEditMedical(a: MedAuth, playerId: string): boolean {
  return isOwn(a, playerId) || EDIT_ROLES.includes(a.role)
}

// under-18 at today's date
export function isMinor(birthDate?: string | null): boolean {
  if (!birthDate) return false
  const d = new Date(birthDate)
  if (isNaN(d.getTime())) return false
  const now = new Date()
  let age = now.getFullYear() - d.getFullYear()
  const m = now.getMonth() - d.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--
  return age < 18
}

export function isMissingMedicalTables(e: any): boolean {
  const msg = (e?.message || '').toLowerCase()
  return (
    (e?.code === '42P01') ||
    (msg.includes('player_medical') && (msg.includes('does not exist') || msg.includes('schema cache'))) ||
    (msg.includes('player_consents') && (msg.includes('does not exist') || msg.includes('schema cache')))
  )
}
