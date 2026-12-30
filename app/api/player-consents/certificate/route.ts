import { NextRequest, NextResponse } from 'next/server'
import { jsPDF } from 'jspdf'
import {
  authMedicalUser, isOwn, isMinor, CONSENT_TYPES, CONSENT_LABELS, CONSENT_DESCRIPTIONS,
  CONSENT_VERSION, isMissingMedicalTables,
} from '@/lib/medical'

export const dynamic = 'force-dynamic'

const VIEW_ROLES = ['admin', 'data_admin', 'physio']

/**
 * GET /api/player-consents/certificate?playerId=...
 *
 * Generates a professional, printable PDF consent record for a player: every
 * consent type with its status, who accepted it (guardian for minors), the
 * date, and the consent-text version. Access mirrors the consent view:
 * the player (own), admin, data_admin, physio.
 */
export async function GET(request: NextRequest) {
  const a = await authMedicalUser()
  if ('error' in a) return a.error
  const playerId = request.nextUrl.searchParams.get('playerId') || a.authUser.id
  const own = isOwn(a, playerId)
  if (!(own || VIEW_ROLES.includes(a.role))) {
    return NextResponse.json({ error: 'You do not have access to these consents' }, { status: 403 })
  }

  try {
    const { data: profile } = await a.admin
      .from('user_profiles').select('name, birth_date, guardian_name').eq('user_id', playerId).maybeSingle()
    const minor = isMinor(profile?.birth_date)

    // Club branding.
    let clubName = 'Rugby Club'
    let primaryColor = '#1A1A2E'
    try {
      const { data: club } = await a.admin
        .from('club_settings').select('club_nickname, primary_color').limit(1).maybeSingle()
      if (club?.club_nickname) clubName = club.club_nickname
      if (club?.primary_color) primaryColor = club.primary_color
    } catch { /* branding is best-effort */ }

    // Consents (may be missing before migration 074 — then all pending).
    let rows: any[] = []
    const { data, error } = await a.admin.from('player_consents').select('*').eq('player_id', playerId)
    if (error && !isMissingMedicalTables(error)) throw error
    rows = data || []
    const byType: Record<string, any> = {}
    rows.forEach((c) => { byType[c.consent_type] = c })

    const hex = primaryColor.replace('#', '')
    const pr = parseInt(hex.substring(0, 2), 16) || 26
    const pg = parseInt(hex.substring(2, 4), 16) || 26
    const pb = parseInt(hex.substring(4, 6), 16) || 46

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
    doc.text('Player Consent Record', margin, 29)

    let y = 52
    doc.setTextColor(40, 40, 40)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14)
    doc.text(profile?.name || 'Player', margin, y)
    y += 7
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(90, 90, 90)
    doc.text(minor ? `Minor (under 18) — consent given by guardian${profile?.guardian_name ? `: ${profile.guardian_name}` : ''}` : 'Adult player — self-consent', margin, y)
    y += 6
    doc.text(`Generated ${new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })} · Consent wording v${CONSENT_VERSION}`, margin, y)
    y += 10

    for (const t of CONSENT_TYPES) {
      const c = byType[t]
      const status = c?.status || 'pending'
      // Row card
      doc.setDrawColor(220, 220, 220)
      doc.setFillColor(250, 250, 250)
      doc.roundedRect(margin, y, pageWidth - margin * 2, 24, 2, 2, 'FD')

      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(30, 30, 30)
      doc.text(CONSENT_LABELS[t], margin + 4, y + 7)

      // Status tag (right)
      const label = status === 'granted' ? 'GRANTED' : status === 'declined' ? 'DECLINED' : 'PENDING'
      if (status === 'granted') doc.setTextColor(26, 140, 70)
      else if (status === 'declined') doc.setTextColor(200, 60, 60)
      else doc.setTextColor(170, 140, 40)
      doc.setFontSize(10)
      doc.text(label, pageWidth - margin - 4, y + 7, { align: 'right' })

      doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(110, 110, 110)
      doc.text(doc.splitTextToSize(CONSENT_DESCRIPTIONS[t], pageWidth - margin * 2 - 8), margin + 4, y + 13)

      if (c && status !== 'pending' && c.accepted_by_name) {
        const when = c.accepted_at ? new Date(c.accepted_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : ''
        const attached = c.document_id ? ' · signed form on file' : ''
        doc.setTextColor(90, 90, 90)
        doc.text(`${status === 'granted' ? 'Accepted' : 'Declined'} by ${c.accepted_by_name}${c.accepted_as === 'guardian' ? ' (guardian)' : ''}${when ? ` on ${when}` : ''}${attached}`, margin + 4, y + 20)
      }
      y += 28
      if (y > 250) { doc.addPage(); y = 20 }
    }

    // Signature line
    y += 6
    doc.setDrawColor(180, 180, 180)
    doc.line(margin, y, margin + 70, y)
    doc.setFontSize(8); doc.setTextColor(130, 130, 130)
    doc.text(minor ? 'Guardian signature' : 'Player signature', margin, y + 5)
    doc.line(pageWidth - margin - 70, y, pageWidth - margin, y)
    doc.text('Date', pageWidth - margin - 70, y + 5)

    doc.setFontSize(7); doc.setTextColor(160, 160, 160)
    doc.text('This record reflects consents captured electronically in TeamMaster. A signed form, where attached, is held on file.', margin, 285)

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'))
    const safeName = (profile?.name || 'player').replace(/[^a-z0-9]+/gi, '-').toLowerCase()
    return new NextResponse(pdfBuffer, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="consent-record-${safeName}.pdf"`,
      },
    })
  } catch (e: any) {
    console.error('[player-consents certificate]', e)
    return NextResponse.json({ error: e.message || 'Could not generate the consent PDF' }, { status: 500 })
  }
}
