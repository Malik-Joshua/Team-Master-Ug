import { NextRequest } from 'next/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// A standalone, login-free confirmation page (served direct as HTML so it works
// from any mail client). Not themed to the club — the recipient may not be
// signed in — but clean and on-brand-neutral.
function page(opts: { ok: boolean; title: string; body: string; accent: string }): Response {
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${opts.title}</title></head>
<body style="margin:0;background:#0f172a;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:440px;margin:48px auto;padding:0 16px;">
    <div style="background:#1e293b;border:1px solid #334155;border-radius:14px;padding:32px 28px;text-align:center;">
      <div style="width:56px;height:56px;border-radius:50%;background:${opts.accent}22;color:${opts.accent};display:flex;align-items:center;justify-content:center;margin:0 auto 18px;font-size:28px;">${opts.ok ? '✓' : '•'}</div>
      <h1 style="color:#f1f5f9;font-size:20px;margin:0 0 10px;">${opts.title}</h1>
      <p style="color:#94a3b8;font-size:15px;line-height:1.5;margin:0;">${opts.body}</p>
    </div>
    <p style="text-align:center;color:#475569;font-size:12px;margin-top:18px;">TeamMaster</p>
  </div>
</body></html>`
  return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') || ''
  const status = request.nextUrl.searchParams.get('status') || ''

  if (!UUID_RE.test(token) || !['available', 'unavailable'].includes(status)) {
    return page({ ok: false, title: 'Invalid link', body: 'This availability link is malformed. Please use the buttons in your selection email.', accent: '#e0a23b' })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return page({ ok: false, title: 'Something went wrong', body: 'We could not record your response. Please tell your coach directly.', accent: '#e05757' })
  const admin = createServiceClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  // Find the selection this token belongs to.
  const { data: sel, error } = await admin
    .from('fixture_team_selections')
    .select('id, match_id')
    .eq('confirm_token', token)
    .maybeSingle()
  if (error || !sel) {
    return page({ ok: false, title: 'Link no longer valid', body: 'This fixture may have changed or the squad was re-selected. Please tell your coach your availability directly.', accent: '#e0a23b' })
  }

  const { error: updErr } = await admin
    .from('fixture_team_selections')
    .update({ availability_status: status, availability_responded_at: new Date().toISOString() })
    .eq('id', sel.id)
  if (updErr) return page({ ok: false, title: 'Something went wrong', body: 'We could not record your response. Please tell your coach directly.', accent: '#e05757' })

  // Opponent for a friendlier message (best-effort).
  const { data: match } = await admin.from('matches').select('opponent, match_date').eq('id', sel.match_id).maybeSingle()
  const vs = match?.opponent ? ` vs ${match.opponent}` : ''

  if (status === 'available') {
    return page({ ok: true, title: "You're confirmed available", body: `Thanks — your coach now knows you're available for the match${vs}. See you there! 🏉`, accent: '#16a34a' })
  }
  return page({ ok: true, title: "Thanks for letting us know", body: `We've recorded that you can't make the match${vs}. Your coach will see this and plan accordingly.`, accent: '#64748b' })
}
