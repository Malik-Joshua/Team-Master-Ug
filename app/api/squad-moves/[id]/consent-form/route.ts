import { NextRequest, NextResponse } from 'next/server'
import { jsPDF } from 'jspdf'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { squadName } from '@/lib/squads'
import { getCoachSquadKeys } from '@/lib/squadCoaches'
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
    // DOB may live on players.date_of_birth rather than user_profiles.birth_date.
    const { data: playerRow } = await sa.from('players').select('date_of_birth').eq('user_id', req.player_user_id).maybeSingle()
    const dob = profile?.birth_date || playerRow?.date_of_birth || null

    // Club branding — matches the official TeamMaster reports: club logo badge,
    // dark header band and gold accent (falls back to initials if no logo).
    let clubName = 'Rugby Club'
    let clubSlogan = ''
    let logoData: { dataUrl: string; format: string } | null = null
    try {
      const { data: club } = await sa.from('club_settings')
        .select('club_nickname, club_slogan, badge_url')
        .order('updated_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(1).maybeSingle()
      if (club?.club_nickname) clubName = String(club.club_nickname)
      if (club?.club_slogan) clubSlogan = String(club.club_slogan)
      if (club?.badge_url) {
        try {
          const imgRes = await fetch(club.badge_url)
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer())
            const ct = (imgRes.headers.get('content-type') || '').toLowerCase()
            const fmt = ct.includes('png') ? 'PNG' : 'JPEG'
            logoData = { dataUrl: `data:${ct || 'image/jpeg'};base64,${buf.toString('base64')}`, format: fmt }
          }
        } catch (imgErr) { console.error('[consent-form] logo fetch failed:', imgErr) }
      }
    } catch { /* branding best-effort */ }
    // Strip emoji the core PDF fonts can't render.
    clubSlogan = clubSlogan.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}️]/gu, '').replace(/\s+/g, ' ').trim()
    const clubInitials = clubName.split(/\s+/).filter((w) => w && !/^the$/i.test(w)).slice(0, 3).map((w) => w[0]?.toUpperCase() || '').join('') || 'RC'

    const fromSquad = squadName(req.from_age_group, req.from_gender)
    const toSquad = squadName(req.to_age_group, req.to_gender)
    const age = ageFrom(dob)
    const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })

    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.width
    const pageHeight = doc.internal.pageSize.height
    const margin = 18
    const contentW = pageWidth - margin * 2
    const accent: [number, number, number] = [201, 162, 39] // gold rule, matches club template

    // ---- Branded header band (logo + club name), matching the reports ----
    const bandH = 42
    doc.setFillColor(17, 17, 17)
    doc.rect(0, 0, pageWidth, bandH, 'F')
    doc.setFillColor(accent[0], accent[1], accent[2])
    doc.rect(0, bandH - 2, pageWidth, 2, 'F')
    // Logo holder (white rounded square with a gold ring) on the left
    const logoSize = 26
    const logoX = margin
    const logoY = (bandH - 2 - logoSize) / 2 + 1
    doc.setFillColor(accent[0], accent[1], accent[2])
    doc.roundedRect(logoX - 1, logoY - 1, logoSize + 2, logoSize + 2, 3, 3, 'F')
    doc.setFillColor(255, 255, 255)
    doc.roundedRect(logoX, logoY, logoSize, logoSize, 2.5, 2.5, 'F')
    if (logoData) {
      try { doc.addImage(logoData.dataUrl, logoData.format, logoX + 2, logoY + 2, logoSize - 4, logoSize - 4) }
      catch (addErr) { console.error('[consent-form] addImage failed:', addErr); logoData = null }
    }
    if (!logoData) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 17, 17)
      doc.text(clubInitials, logoX + logoSize / 2, logoY + logoSize / 2 + 2, { align: 'center' })
    }
    // Club name + slogan beside the logo
    const textX = logoX + logoSize + 8
    doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255)
    const nameUpper = clubName.toUpperCase()
    doc.setFontSize(nameUpper.length > 26 ? 15 : nameUpper.length > 18 ? 18 : 21)
    doc.text(nameUpper, textX, clubSlogan ? 18 : 20)
    if (clubSlogan) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(accent[0], accent[1], accent[2])
      doc.text(clubSlogan.toUpperCase(), textX, 25)
    }
    // Document-type pill below the club name
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5)
    const pill = 'GUARDIAN CONSENT — PLAYING UP'
    const pillY = clubSlogan ? 29 : 27
    const pillW = doc.getTextWidth(pill) + 8
    doc.setDrawColor(accent[0], accent[1], accent[2]); doc.setLineWidth(0.4)
    doc.roundedRect(textX, pillY, pillW, 6, 3, 3, 'S')
    doc.setTextColor(accent[0], accent[1], accent[2])
    doc.text(pill, textX + 4, pillY + 4)

    // Player name
    let y = 60
    doc.setTextColor(22, 22, 22); doc.setFont('helvetica', 'bold'); doc.setFontSize(16)
    doc.text(profile?.name || 'Player', margin, y)
    y += 9

    // Info card (2x2 grid, no arrow glyphs)
    const cardH = 32
    doc.setFillColor(247, 247, 249); doc.setDrawColor(228, 228, 232); doc.setLineWidth(0.2)
    doc.roundedRect(margin, y, contentW, cardH, 2, 2, 'FD')
    const colL = margin + 6
    const colR = margin + contentW / 2 + 2
    const field = (x: number, yy: number, label: string, value: string) => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(135, 135, 143)
      doc.text(label.toUpperCase(), x, yy)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5); doc.setTextColor(30, 30, 30)
      doc.text(value || '—', x, yy + 6)
    }
    field(colL, y + 9, 'Player', profile?.name || '—')
    field(colR, y + 9, 'Age', age != null ? `${age} years` : '—')
    field(colL, y + 23, 'Current squad', fromSquad || '—')
    field(colR, y + 23, 'Requested squad (moving up to)', toSquad || '—')
    y += cardH + 13

    // Consent declaration
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(28, 28, 28)
    doc.text('Consent declaration', margin, y); y += 2.5
    doc.setDrawColor(accent[0], accent[1], accent[2]); doc.setLineWidth(0.7); doc.line(margin, y, margin + 30, y)
    doc.setLineWidth(0.2); y += 8
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(55, 55, 55)
    const statement =
      `I am the parent or legal guardian of the player named above. I give my written consent for them to ` +
      `train and play for ${toSquad}, an age group above their own (${fromSquad || 'their current group'}). ` +
      `I understand this means they may train and compete alongside and against older players, that the club ` +
      `has explained its duty-of-care, player-matching and bio-banding considerations to me, and that I may ` +
      `withdraw this consent in writing at any time.`
    const lines = doc.splitTextToSize(statement, contentW)
    doc.text(lines, margin, y); y += lines.length * 5.2 + 7

    // Consent checkbox line
    doc.setDrawColor(90, 90, 90); doc.setLineWidth(0.4); doc.rect(margin, y - 3.6, 4.2, 4.2)
    doc.setLineWidth(0.2)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(30, 30, 30)
    doc.text('I give my consent for this move.', margin + 7, y)
    y += 14

    // Guardian details
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(28, 28, 28)
    doc.text('Guardian details', margin, y); y += 2.5
    doc.setDrawColor(accent[0], accent[1], accent[2]); doc.setLineWidth(0.7); doc.line(margin, y, margin + 30, y)
    doc.setLineWidth(0.2); y += 9
    const detail = (label: string, value?: string | null) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(120, 120, 128)
      doc.text(label, margin, y)
      doc.setDrawColor(205, 205, 210); doc.line(margin + 40, y + 1, pageWidth - margin, y + 1)
      if (value && value.trim()) { doc.setTextColor(30, 30, 30); doc.setFontSize(10); doc.text(value, margin + 42, y) }
      y += 11.5
    }
    detail('Name', profile?.guardian_name)
    detail('Relationship', profile?.guardian_relationship)
    detail('Phone', profile?.guardian_phone)
    detail('Email', profile?.guardian_email)
    y += 12

    // Signature block
    doc.setDrawColor(90, 90, 90); doc.setLineWidth(0.4)
    doc.line(margin, y, margin + 80, y)
    doc.line(pageWidth - margin - 64, y, pageWidth - margin, y)
    doc.setLineWidth(0.2)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(110, 110, 110)
    doc.text('Guardian signature', margin, y + 5)
    doc.text('Date', pageWidth - margin - 64, y + 5)

    // Footer
    doc.setDrawColor(230, 230, 233); doc.setLineWidth(0.3); doc.line(margin, pageHeight - 20, pageWidth - margin, pageHeight - 20)
    doc.setFontSize(7.5); doc.setTextColor(150, 150, 155)
    doc.text(`${clubName} · Generated ${today} · Move request ${String(req.id).slice(0, 8)}`, margin, pageHeight - 13)
    doc.text('Once signed, return this form to the club’s Data Admin to upload before the move is approved.', margin, pageHeight - 8.5)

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
//   Allowed for: managers (data_admin/admin), the coach who REQUESTED the move
//   (so the coach who triggered the protocol can attach the consent they
//   collected — e.g. while an over-cap move waits on admin authorization), and
//   the receiving squad's coach. Stores it as a private player_documents row
//   (doc_type 'consent_form') and links it to the request via
//   guardian_document_id.
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const a = await authUserRole()
  if ('error' in a) return a.error
  try {
    const sa = admin()
    const { data: req, error: reqErr } = await sa.from('squad_move_requests').select('*').eq('id', params.id).single()
    if (reqErr || !req) return NextResponse.json({ error: 'Request not found' }, { status: 404 })

    // Authorise: managers always; otherwise a coach who requested this move or
    // who coaches the destination squad (the receiving coach).
    if (!MANAGER_ROLES.includes(a.role)) {
      let allowed = false
      if (COACH_ROLES.includes(a.role)) {
        if (req.requested_by === a.user.id) {
          allowed = true
        } else {
          const keys = await getCoachSquadKeys(sa, a.user.id)
          if (keys && keys.has(`${req.to_age_group}:${req.to_gender}`)) allowed = true
        }
      }
      if (!allowed) {
        return NextResponse.json({ error: 'Only the requesting or receiving coach, the Data Admin or an admin can upload the signed consent form.' }, { status: 403 })
      }
    }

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
