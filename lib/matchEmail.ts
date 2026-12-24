import { escapeHtml } from '@/lib/email'

export interface MatchSelectionEmailParams {
  playerName: string
  opponent: string
  matchDateLabel: string
  venue?: string | null
  competition?: string | null
  isStarting: boolean
  isSubstitute: boolean
  position?: string | null
  jerseyNumber?: number | null
  isCaptain?: boolean
  isAssistantCaptain?: boolean
  confirmToken: string
  clubName?: string | null
}

// Builds the "you've been selected — confirm your availability" email. Two
// tokenised links (available / can't make it) let the player respond without
// logging in; the coach sees the result on the fixture.
export function buildMatchSelectionContent(params: MatchSelectionEmailParams) {
  const base = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  const confirm = (status: 'available' | 'unavailable') =>
    `${base}/api/fixtures/confirm-availability?token=${encodeURIComponent(params.confirmToken)}&status=${status}`
  const club = params.clubName?.trim() || 'your club'

  const roleBits: string[] = []
  if (params.isCaptain) roleBits.push('Captain')
  else if (params.isAssistantCaptain) roleBits.push('Vice-Captain')
  roleBits.push(params.isSubstitute ? 'Substitute' : params.isStarting ? 'Starting XV' : 'Squad')
  if (params.position) roleBits.push(params.position)
  if (params.jerseyNumber) roleBits.push(`#${params.jerseyNumber}`)
  const roleLine = roleBits.join(' · ')

  const subject = `You're selected vs ${params.opponent} — confirm your availability`

  const detailRow = (label: string, value: string) => `
    <tr>
      <td style="padding: 4px 0; font-size: 13px; color: #6b7280;">${escapeHtml(label)}</td>
      <td style="padding: 4px 0; font-size: 14px; font-weight: 600; color: #111827; text-align: right;">${escapeHtml(value)}</td>
    </tr>`

  const html = `
  <div style="font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #1a1a1a;">
    <div style="background: #111827; padding: 24px; border-radius: 12px 12px 0 0; text-align: center;">
      <h1 style="color: #ffffff; margin: 0; font-size: 20px;">🏉 Team Selection</h1>
    </div>
    <div style="background: #ffffff; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 12px 12px; padding: 32px 28px;">
      <p style="font-size: 15px; margin: 0 0 16px;">Hi ${escapeHtml(params.playerName)},</p>
      <p style="font-size: 15px; line-height: 1.5; margin: 0 0 20px;">
        You've been selected to represent <strong>${escapeHtml(club)}</strong> for the upcoming fixture. Please confirm whether you're available.
      </p>
      <table style="width: 100%; border-collapse: collapse; background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px; margin: 0 0 24px;">
        <tbody style="display: block; padding: 12px 16px;">
          ${detailRow('Opponent', `vs ${params.opponent}`)}
          ${detailRow('Date', params.matchDateLabel)}
          ${params.venue ? detailRow('Venue', params.venue) : ''}
          ${params.competition ? detailRow('Competition', params.competition) : ''}
          ${detailRow('Your role', roleLine)}
        </tbody>
      </table>
      <p style="font-size: 14px; font-weight: 600; margin: 0 0 12px;">Can you play?</p>
      <table style="width: 100%; border-collapse: collapse;"><tr>
        <td style="padding-right: 6px; width: 50%;">
          <a href="${confirm('available')}" style="display: block; text-align: center; background: #16a34a; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 0; border-radius: 8px;">✓ I'm available</a>
        </td>
        <td style="padding-left: 6px; width: 50%;">
          <a href="${confirm('unavailable')}" style="display: block; text-align: center; background: #ffffff; color: #b91c1c; border: 1px solid #fecaca; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 0; border-radius: 8px;">✗ Can't make it</a>
        </td>
      </tr></table>
      <p style="font-size: 13px; color: #6b7280; margin: 24px 0 0; line-height: 1.5;">
        Your coach will see your response. If you weren't expecting this, you can ignore the email.
      </p>
    </div>
  </div>`

  const text = `Hi ${params.playerName},

You've been selected to represent ${club} for the upcoming fixture:

Opponent: vs ${params.opponent}
Date: ${params.matchDateLabel}${params.venue ? `\nVenue: ${params.venue}` : ''}${params.competition ? `\nCompetition: ${params.competition}` : ''}
Your role: ${roleLine}

Please confirm your availability:
  I'm available:   ${confirm('available')}
  Can't make it:   ${confirm('unavailable')}

Your coach will see your response.`

  return { subject, html, text }
}
