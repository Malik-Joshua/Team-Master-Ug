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

    // Club branding — matches the official TeamMaster reports (logo badge,
    // dark header band, gold accent).
    let clubName = 'Rugby Club'
    let clubSlogan = ''
    let logoData: { dataUrl: string; format: string } | null = null
    try {
      const { data: club } = await a.admin
        .from('club_settings')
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
        } catch (imgErr) { console.error('[consent-cert] logo fetch failed:', imgErr) }
      }
    } catch { /* branding is best-effort */ }
    clubSlogan = clubSlogan.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}️]/gu, '').replace(/\s+/g, ' ').trim()
    const clubInitials = clubName.split(/\s+/).filter((w) => w && !/^the$/i.test(w)).slice(0, 3).map((w) => w[0]?.toUpperCase() || '').join('') || 'RC'

    // Consents (may be missing before migration 074 — then all pending).
    let rows: any[] = []
    const { data, error } = await a.admin.from('player_consents').select('*').eq('player_id', playerId)
    if (error && !isMissingMedicalTables(error)) throw error
    rows = data || []
    const byType: Record<string, any> = {}
    rows.forEach((c) => { byType[c.consent_type] = c })

    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.width
    const margin = 20
    const accent: [number, number, number] = [201, 162, 39] // gold rule, matches club template

    // ---- Branded header band (logo + club name), matching the reports ----
    const bandH = 42
    doc.setFillColor(17, 17, 17)
    doc.rect(0, 0, pageWidth, bandH, 'F')
    doc.setFillColor(accent[0], accent[1], accent[2])
    doc.rect(0, bandH - 2, pageWidth, 2, 'F')
    const logoSize = 26
    const logoX = margin
    const logoY = (bandH - 2 - logoSize) / 2 + 1
    doc.setFillColor(accent[0], accent[1], accent[2])
    doc.roundedRect(logoX - 1, logoY - 1, logoSize + 2, logoSize + 2, 3, 3, 'F')
    doc.setFillColor(255, 255, 255)
    doc.roundedRect(logoX, logoY, logoSize, logoSize, 2.5, 2.5, 'F')
    if (logoData) {
      try { doc.addImage(logoData.dataUrl, logoData.format, logoX + 2, logoY + 2, logoSize - 4, logoSize - 4) }
      catch (addErr) { console.error('[consent-cert] addImage failed:', addErr); logoData = null }
    }
    if (!logoData) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 17, 17)
      doc.text(clubInitials, logoX + logoSize / 2, logoY + logoSize / 2 + 2, { align: 'center' })
    }
    const textX = logoX + logoSize + 8
    doc.setFont('helvetica', 'bold'); doc.setTextColor(255, 255, 255)
    const nameUpper = clubName.toUpperCase()
    doc.setFontSize(nameUpper.length > 26 ? 15 : nameUpper.length > 18 ? 18 : 21)
    doc.text(nameUpper, textX, clubSlogan ? 18 : 20)
    if (clubSlogan) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(accent[0], accent[1], accent[2])
      doc.text(clubSlogan.toUpperCase(), textX, 25)
    }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5)
    const pill = 'PLAYER CONSENT RECORD'
    const pillY = clubSlogan ? 29 : 27
    const pillW = doc.getTextWidth(pill) + 8
    doc.setDrawColor(accent[0], accent[1], accent[2]); doc.setLineWidth(0.4)
    doc.roundedRect(textX, pillY, pillW, 6, 3, 3, 'S')
    doc.setTextColor(accent[0], accent[1], accent[2])
    doc.text(pill, textX + 4, pillY + 4)

    let y = 56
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
