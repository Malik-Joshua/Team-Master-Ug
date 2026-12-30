import { NextRequest, NextResponse } from 'next/server'
import { jsPDF } from 'jspdf'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { squadName } from '@/lib/squads'
import {
  DOCUMENT_BUCKET, ALLOWED_MIME, MAX_DOC_BYTES, isMissingDocTable,
} from '@/lib/playerDocuments'

export const dynamic = 'force-dynamic'

const COACH_ROLES = ['coach', 'asst_coach']
const MANAGER_ROLES = ['admin', 'data_admin']

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Server configuration error')
  return createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function authUserRole() {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !user) return { error: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) }
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', user.id).single()
  return { user, role: profile?.role || 'player' }
}

function ageFrom(birth?: string | null): number | null {
  if (!birth) return null
  const d = new Date(birth)
  if (isNaN(d.getTime())) return null
  const now = new Date()
  let age = now.getFullYear() - d.getFullYear()
  const m = now.getMonth() - d.getMonth()
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--
  return age
}

// GET — generate a pre-filled, printable guardian consent form for this move.
//   Available to the receiving coach and to managers (data_admin/admin), who
//   send it to the guardian to sign.
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const a = await authUserRole()
  if ('error' in a) return a.error
  if (!COACH_ROLES.includes(a.role) && !MANAGER_ROLES.includes(a.role)) {
    return NextResponse.json({ error: 'You do not have access to this move request' }, { status: 403 })
  }
  try {
    const sa = admin()
    const { data: req, error: reqErr } = await sa.from('squad_move_requests').select('*').eq('id', params.id).single()
    if (reqErr || !req) return NextResponse.json({ error: 'Request not found' }, { status: 404 })

    const { data: profile } = await sa.from('user_profiles')
      .select('name, birth_date, guardian_name, guardian_relationship, guardian_phone, guardian_email')
      .eq('user_id', req.player_user_id).maybeSingle()

    // Club branding (best-effort).
    let clubName = 'Rugby Club'
    let primaryColor = '#1A1A2E'
    try {
      const { data: club } = await sa.from('club_settings').select('club_nickname, primary_color').limit(1).maybeSingle()
      if (club?.club_nickname) clubName = club.club_nickname
      if (club?.primary_color) primaryColor = club.primary_color
    } catch { /* branding best-effort */ }

    const hex = primaryColor.replace('#', '')
    const pr = parseInt(hex.substring(0, 2), 16) || 26
    const pg = parseInt(hex.substring(2, 4), 16) || 26
    const pb = parseInt(hex.substring(4, 6), 16) || 46

    const fromSquad = squadName(req.from_age_group, req.from_gender)
    const toSquad = squadName(req.to_age_group, req.to_gender)
    const age = ageFrom(profile?.birth_date)

    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.width
    const margin = 20

    // Header band
    doc.setFillColor(pr, pg, pb)
    doc.rect(0, 0, pageWidth, 38, 'F')
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(20)
    doc.text(clubName, margin, 18)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(12)
    doc.text('Guardian Consent — Playing Up an Age Group', margin, 29)

    let y = 52
    doc.setTextColor(40, 40, 40)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13)
    doc.text(profile?.name || 'Player', margin, y)
    y += 7
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(90, 90, 90)
    doc.text(`${age != null ? `Age ${age} · ` : ''}Current squad: ${fromSquad || '—'}  →  Requested squad: ${toSquad}`, margin, y)
    y += 12

    // Statement
    doc.setTextColor(40, 40, 40); doc.setFontSize(10)
    const statement =
      `I am the parent or legal guardian of the player named above. I give my written consent for them to ` +
      `train and play for ${toSquad}, which is an age group above their own age group (${fromSquad || 'their current group'}). ` +
      `I confirm that I understand this means they may train and compete alongside and against older players, ` +
      `and that the club has explained its duty-of-care, matching and bio-banding considerations to me. ` +
      `I understand I may withdraw this consent in writing at any time.`
    doc.text(doc.splitTextToSize(statement, pageWidth - margin * 2), margin, y)
    y += 34

    // Guardian details (prefilled from registration where available)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(30, 30, 30)
    doc.text('Guardian details', margin, y); y += 7
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(60, 60, 60)
    const line = (label: string, value?: string | null) => {
      doc.setTextColor(120, 120, 120); doc.text(label, margin, y)
      doc.setTextColor(40, 40, 40)
      doc.text(value && value.trim() ? value : '______________________________', margin + 42, y)
      y += 8
    }
    line('Name', profile?.guardian_name)
    line('Relationship', profile?.guardian_relationship)
    line('Phone', profile?.guardian_phone)
    line('Email', profile?.guardian_email)
    y += 8

    // Signature lines
    doc.setDrawColor(150, 150, 150)
    doc.line(margin, y, margin + 80, y)
    doc.line(pageWidth - margin - 60, y, pageWidth - margin, y)
    doc.setFontSize(8); doc.setTextColor(120, 120, 120)
    doc.text('Guardian signature', margin, y + 5)
    doc.text('Date', pageWidth - margin - 60, y + 5)

    // Footer
    doc.setFontSize(7); doc.setTextColor(160, 160, 160)
    doc.text(
      `Generated ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })} · Move request ${String(req.id).slice(0, 8)} · Once signed, return this form to the club's Data Admin to upload before the move is approved.`,
      margin, 285, { maxWidth: pageWidth - margin * 2 },
    )

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'))
    const safe = (profile?.name || 'player').replace(/[^a-z0-9]+/gi, '-').toLowerCase()
    return new NextResponse(pdfBuffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="guardian-consent-${safe}.pdf"`,
      },
    })
  } catch (e: any) {
    console.error('[squad-moves consent-form GET]', e)
    return NextResponse.json({ error: e.message || 'Could not generate the consent form' }, { status: 500 })
  }
}

// POST — upload the SIGNED guardian consent form and attach it to this move.
//   Managers (data_admin/admin) only: they file the signed form. Stores it as
//   a private player_documents row (doc_type 'consent_form') and links it to
//   the request via guardian_document_id.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const a = await authUserRole()
  if ('error' in a) return a.error
  if (!MANAGER_ROLES.includes(a.role)) {
    return NextResponse.json({ error: 'Only the Data Admin or an admin can upload the signed consent form.' }, { status: 403 })
  }
  try {
    const sa = admin()
    const { data: req, error: reqErr } = await sa.from('squad_move_requests').select('*').eq('id', params.id).single()
    if (reqErr || !req) return NextResponse.json({ error: 'Request not found' }, { status: 404 })

    const form = await request.formData()
    const file = form.get('file') as File | null
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    if (!ALLOWED_MIME.has(file.type)) {
      return NextResponse.json({ error: 'File must be a PDF or image (JPG, PNG, WebP, HEIC)' }, { status: 400 })
    }
    if (file.size > MAX_DOC_BYTES) {
      return NextResponse.json({ error: 'File must be under 10MB' }, { status: 400 })
    }

    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${req.player_user_id}/consent_form-move-${Date.now()}.${ext}`
    const bytes = Buffer.from(await file.arrayBuffer())

    const { error: upErr } = await sa.storage.from(DOCUMENT_BUCKET).upload(path, bytes, { upsert: false, contentType: file.type })
    if (upErr) {
      if (/bucket not found/i.test(upErr.message || '')) {
        return NextResponse.json({ error: 'Document storage is not set up yet. Run migration 072_player_documents.sql.', migrationRequired: true }, { status: 400 })
      }
      return NextResponse.json({ error: `Upload failed: ${upErr.message}` }, { status: 500 })
    }

    const { data: docRow, error: insErr } = await sa.from('player_documents').insert({
      player_id: req.player_user_id,
      doc_type: 'consent_form',
      file_name: file.name,
      storage_path: path,
      mime_type: file.type,
      file_size: file.size,
      status: 'pending',
      uploaded_by: a.user.id,
    }).select().single()
    if (insErr) {
      await sa.storage.from(DOCUMENT_BUCKET).remove([path]).catch(() => {})
      if (isMissingDocTable(insErr)) {
        return NextResponse.json({ error: 'Documents table is not set up yet. Run migration 072_player_documents.sql.', migrationRequired: true }, { status: 400 })
      }
      throw insErr
    }

    // Link it to the move request.
    const { error: linkErr } = await sa.from('squad_move_requests')
      .update({ guardian_document_id: docRow.id }).eq('id', params.id)
    if (linkErr) {
      if (linkErr.code === '42703' || linkErr.code === 'PGRST204' || /column .* does not exist|could not find the .* column/i.test(linkErr.message || '')) {
        return NextResponse.json({ error: 'The consent-form link column is missing. Run migration 077_move_guardian_consent.sql.', migrationRequired: true }, { status: 400 })
      }
      throw linkErr
    }

    return NextResponse.json({ document: docRow, linked: true }, { status: 201 })
  } catch (e: any) {
    console.error('[squad-moves consent-form POST]', e)
    return NextResponse.json({ error: e.message || 'Internal server error' }, { status: 500 })
  }
}
