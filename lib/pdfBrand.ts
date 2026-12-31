import type { jsPDF } from 'jspdf'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Shared PDF branding for every document TeamMaster generates (squad lists,
 * consent forms, reports, certificates) so they all read as one system:
 *   - a dark header band carrying the club logo, name and slogan,
 *   - a gold accent rule under the band and on section headings,
 *   - the club's OWN colours when they are rich enough to use, otherwise a
 *     TeamMaster dark-navy + gold fallback (so a club that left its colour at
 *     near-white still gets a crisp, professional document).
 *
 * Use loadClubBranding() once per request, then drawBrandedHeader() /
 * drawBrandedFooter() / sectionBar() to lay the document out.
 */

export type RGB = [number, number, number]

export interface ClubBranding {
  clubName: string
  clubSlogan: string
  initials: string
  logo: { dataUrl: string; format: 'PNG' | 'JPEG' } | null
  band: RGB       // header band + section bars (dark, white text reads on it)
  bandText: RGB   // contrast text for the band
  accent: RGB     // gold rule / secondary accent
}

// TeamMaster house fallbacks — used when the club colour is unusable (too light
// for a band, too dark for an accent) or not set.
const FALLBACK_BAND: RGB = [17, 17, 17]       // near-black, matches reports/consent
const FALLBACK_ACCENT: RGB = [201, 162, 39]   // club gold

export function hexToRgb(hex?: string | null): RGB | null {
  if (!hex) return null
  const clean = String(hex).replace('#', '').trim()
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null
  const n = parseInt(full, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

// Relative luminance 0..1 (perceptual-ish), for light/dark decisions.
function luminance([r, g, b]: RGB): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

/** A band colour must be dark enough that white text reads on it. */
function usableBand(c: RGB | null): c is RGB {
  return !!c && luminance(c) <= 0.62
}

/** An accent must be bright/saturated enough to pop on a dark band. */
function usableAccent(c: RGB | null): c is RGB {
  if (!c) return false
  const l = luminance(c)
  return l >= 0.22 && l <= 0.95
}

export function strlpEmoji(s: string): string {
  return s
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Load club name/slogan/colours and (best-effort) the badge image as a data URL
 * jsPDF can embed. Never throws — returns house defaults on any failure.
 */
export async function loadClubBranding(sa: SupabaseClient): Promise<ClubBranding> {
  let clubName = 'Team Master'
  let clubSlogan = ''
  let primary: RGB | null = null
  let secondary: RGB | null = null
  let badgeUrl: string | null = null

  try {
    const { data: club } = await sa
      .from('club_settings')
      .select('club_nickname, club_slogan, primary_color, secondary_color, badge_url')
      .order('updated_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (club?.club_nickname) clubName = String(club.club_nickname)
    if (club?.club_slogan) clubSlogan = String(club.club_slogan)
    primary = hexToRgb(club?.primary_color)
    secondary = hexToRgb(club?.secondary_color)
    if (club?.badge_url) badgeUrl = String(club.badge_url)
  } catch { /* house defaults */ }

  let logo: ClubBranding['logo'] = null
  if (badgeUrl) {
    try {
      const res = await fetch(badgeUrl)
      if (res.ok) {
        const ct = (res.headers.get('content-type') || '').toLowerCase()
        const buf = Buffer.from(await res.arrayBuffer())
        const isPng = ct.includes('png') || /\.png$/i.test(badgeUrl)
        const isJpg = ct.includes('jpeg') || ct.includes('jpg') || /\.jpe?g$/i.test(badgeUrl)
        if ((isPng || isJpg) && buf.length > 0) {
          const format = isPng ? 'PNG' : 'JPEG'
          logo = { dataUrl: `data:image/${format.toLowerCase()};base64,${buf.toString('base64')}`, format }
        }
      }
    } catch { /* render without the badge */ }
  }

  const band: RGB = usableBand(primary) ? primary : FALLBACK_BAND
  const accent: RGB = usableAccent(secondary)
    ? secondary
    : (usableAccent(primary) && !usableBand(primary)) ? primary : FALLBACK_ACCENT
  const bandText: RGB = luminance(band) < 0.6 ? [255, 255, 255] : [20, 20, 20]

  clubSlogan = strlpEmoji(clubSlogan)
  const initials = clubName
    .split(/\s+/)
    .filter((w) => w && !/^the$/i.test(w))
    .slice(0, 3)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'TM'

  return { clubName, clubSlogan, initials, logo, band, bandText, accent }
}

export interface HeaderOpts {
  margin?: number
  /** Small outlined pill under the club name, e.g. "MATCH DAY SQUAD LIST". */
  pill?: string
  /** Plain subtitle line under the club name when no pill is used. */
  subtitle?: string
}

/**
 * Draw the branded header band. Returns the y-coordinate where body content
 * should begin.
 */
export function drawBrandedHeader(doc: jsPDF, b: ClubBranding, opts: HeaderOpts = {}): number {
  const margin = opts.margin ?? 18
  const pageWidth = doc.internal.pageSize.width
  const bandH = 42

  doc.setFillColor(b.band[0], b.band[1], b.band[2])
  doc.rect(0, 0, pageWidth, bandH, 'F')
  doc.setFillColor(b.accent[0], b.accent[1], b.accent[2])
  doc.rect(0, bandH - 2, pageWidth, 2, 'F')

  // Logo holder: white rounded square with a gold ring, so transparent or
  // dark logos stay visible against the band.
  const logoSize = 26
  const logoX = margin
  const logoY = (bandH - 2 - logoSize) / 2 + 1
  doc.setFillColor(b.accent[0], b.accent[1], b.accent[2])
  doc.roundedRect(logoX - 1, logoY - 1, logoSize + 2, logoSize + 2, 3, 3, 'F')
  doc.setFillColor(255, 255, 255)
  doc.roundedRect(logoX, logoY, logoSize, logoSize, 2.5, 2.5, 'F')
  let haveLogo = false
  if (b.logo) {
    try {
      doc.addImage(b.logo.dataUrl, b.logo.format, logoX + 2, logoY + 2, logoSize - 4, logoSize - 4)
      haveLogo = true
    } catch { haveLogo = false }
  }
  if (!haveLogo) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 17, 17)
    doc.text(b.initials, logoX + logoSize / 2, logoY + logoSize / 2 + 2, { align: 'center' })
  }

  const textX = logoX + logoSize + 8
  doc.setFont('helvetica', 'bold')
  doc.setTextColor(b.bandText[0], b.bandText[1], b.bandText[2])
  const nameUpper = b.clubName.toUpperCase()
  doc.setFontSize(nameUpper.length > 26 ? 15 : nameUpper.length > 18 ? 18 : 21)
  doc.text(nameUpper, textX, b.clubSlogan ? 18 : 20)
  if (b.clubSlogan) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9)
    doc.setTextColor(b.accent[0], b.accent[1], b.accent[2])
    doc.text(b.clubSlogan.toUpperCase(), textX, 25)
  }

  if (opts.pill) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5)
    const pillY = b.clubSlogan ? 29 : 27
    const pill = opts.pill.toUpperCase()
    const pillW = doc.getTextWidth(pill) + 8
    doc.setDrawColor(b.accent[0], b.accent[1], b.accent[2]); doc.setLineWidth(0.4)
    doc.roundedRect(textX, pillY, pillW, 6, 3, 3, 'S')
    doc.setTextColor(b.accent[0], b.accent[1], b.accent[2])
    doc.text(pill, textX + 4, pillY + 4)
  } else if (opts.subtitle) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(11)
    doc.setTextColor(b.bandText[0], b.bandText[1], b.bandText[2])
    doc.text(opts.subtitle, textX, b.clubSlogan ? 31 : 30)
  }

  doc.setLineWidth(0.2)
  return bandH + 16
}

/** A filled section bar (dark band colour, white caption) with a gold tick. */
export function sectionBar(doc: jsPDF, b: ClubBranding, title: string, x: number, y: number, width: number): void {
  const h = 9
  doc.setFillColor(b.band[0], b.band[1], b.band[2])
  doc.rect(x, y - 5, width, h, 'F')
  doc.setFillColor(b.accent[0], b.accent[1], b.accent[2])
  doc.rect(x, y - 5, 2.4, h, 'F') // gold tick on the left edge
  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12)
  doc.text(title, x + 5, y + 1.5)
}

export function drawBrandedFooter(doc: jsPDF, b: ClubBranding, left: string, right?: string): void {
  const pageWidth = doc.internal.pageSize.width
  const pageHeight = doc.internal.pageSize.height
  const margin = 18
  doc.setDrawColor(224, 224, 228); doc.setLineWidth(0.3)
  doc.line(margin, pageHeight - 14, pageWidth - margin, pageHeight - 14)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(150, 150, 155)
  doc.text(left, margin, pageHeight - 9)
  if (right) doc.text(right, pageWidth - margin - doc.getTextWidth(right), pageHeight - 9)
}
