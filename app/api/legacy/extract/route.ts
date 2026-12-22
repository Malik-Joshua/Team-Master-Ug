import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const EDITOR_ROLES = ['admin', 'data_admin']

// Fields we ask the model to extract, per category. Kept in sync with the
// legacy_* tables and the manual/CSV forms.
const PLAYER_FIELDS = ['name', 'caps', 'tries', 'tackles_made', 'minutes_played', 'ball_carries', 'points', 'yellow_cards', 'red_cards', 'training_sessions', 'training_present']
const CLUB_FIELDS = ['played', 'won', 'drawn', 'lost', 'points_for', 'points_against', 'tries_for', 'tries_against', 'honours']

function promptFor(category: string): string {
  if (category === 'club_record') {
    return `This image is a rugby club's historical season record. Extract a SINGLE JSON object with these keys: ${CLUB_FIELDS.join(', ')}. ` +
      `All except "honours" are integers (use 0 when absent). "honours" is a short text of any trophies/titles (empty string if none). ` +
      `Respond with ONLY the JSON object, no prose, no code fences.`
  }
  // default: player_stats
  return `This image is a rugby team's historical player statistics sheet. Extract a JSON ARRAY where each element is one player with these keys: ${PLAYER_FIELDS.join(', ')}. ` +
    `"name" is the player's full name (string); every other field is an integer (use 0 when a cell is blank or absent). ` +
    `"caps" = appearances/games. "training_present" = sessions attended, "training_sessions" = total sessions. ` +
    `Include every player row you can read. Respond with ONLY the JSON array, no prose, no code fences.`
}

// Pull the first JSON array or object out of a model response (tolerates code
// fences / stray prose around it).
function parseJsonLoose(text: string): any {
  let t = (text || '').trim()
  t = t.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim()
  try { return JSON.parse(t) } catch {}
  const arrStart = t.indexOf('['); const arrEnd = t.lastIndexOf(']')
  if (arrStart >= 0 && arrEnd > arrStart) { try { return JSON.parse(t.slice(arrStart, arrEnd + 1)) } catch {} }
  const objStart = t.indexOf('{'); const objEnd = t.lastIndexOf('}')
  if (objStart >= 0 && objEnd > objStart) { try { return JSON.parse(t.slice(objStart, objEnd + 1)) } catch {} }
  return null
}

const toInt = (v: any) => Math.max(0, Math.floor(Number(String(v ?? '').replace(/[^0-9.\-]/g, '')) || 0))

async function callAnthropic(apiKey: string, mediaType: string, base64: string, prompt: string): Promise<string> {
  const model = process.env.LEGACY_AI_MODEL || 'claude-sonnet-5-6'
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model, max_tokens: 4096,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: base64 } },
        { type: 'text', text: prompt },
      ] }],
    }),
  })
  if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
  const j = await res.json()
  return (j.content || []).map((c: any) => c.text || '').join('')
}

async function callXai(apiKey: string, dataUrl: string, prompt: string): Promise<string> {
  const model = process.env.LEGACY_AI_MODEL || 'grok-4'
  const res = await fetch('https://api.x.ai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model, temperature: 0,
      messages: [{ role: 'user', content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: dataUrl } },
      ] }],
    }),
  })
  if (!res.ok) throw new Error(`AI request failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
  const j = await res.json()
  return j.choices?.[0]?.message?.content || ''
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user: authUser }, error } = await supabase.auth.getUser()
  if (error || !authUser) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { data: profile } = await supabase.from('user_profiles').select('role').eq('user_id', authUser.id).single()
  if (!profile || !EDITOR_ROLES.includes(profile.role)) {
    return NextResponse.json({ error: 'Unauthorized: admin access required' }, { status: 403 })
  }

  try {
    const body = await request.json()
    const category = body.category === 'club_record' ? 'club_record' : 'player_stats'
    const dataUrl: string = body.dataUrl || ''
    const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl)
    if (!m) return NextResponse.json({ error: 'Please upload a JPG, PNG or WebP image of the sheet.' }, { status: 400 })
    const mediaType = m[1]; const base64 = m[2]
    // ~20MB cap on the decoded image.
    if (base64.length * 0.75 > 20 * 1024 * 1024) return NextResponse.json({ error: 'Image is too large (max 20MB).' }, { status: 400 })

    const anthropicKey = process.env.ANTHROPIC_API_KEY
    const xaiKey = process.env.XAI_API_KEY
    let raw: string
    let providerUsed: string
    if (anthropicKey) { raw = await callAnthropic(anthropicKey, mediaType, base64, promptFor(category)); providerUsed = 'anthropic' }
    else if (xaiKey) { raw = await callXai(xaiKey, dataUrl, promptFor(category)); providerUsed = 'xai' }
    else return NextResponse.json({ error: 'No AI key configured. Add ANTHROPIC_API_KEY or XAI_API_KEY to the server.' }, { status: 503 })

    const parsed = parseJsonLoose(raw)
    if (!parsed) return NextResponse.json({ error: 'Could not read structured data from that image. Try a clearer scan.', raw: raw.slice(0, 500) }, { status: 422 })

    if (category === 'club_record') {
      const o: any = Array.isArray(parsed) ? parsed[0] || {} : parsed
      const row: any = { honours: typeof o.honours === 'string' ? o.honours : '' }
      for (const f of CLUB_FIELDS) if (f !== 'honours') row[f] = toInt(o[f])
      return NextResponse.json({ category, provider: providerUsed, row })
    }

    const arr = Array.isArray(parsed) ? parsed : [parsed]
    const rows = arr
      .filter((o: any) => o && (o.name || o.player || o.player_name))
      .map((o: any) => {
        const row: any = { name: String(o.name || o.player || o.player_name || '').trim() }
        for (const f of PLAYER_FIELDS) if (f !== 'name') row[f] = toInt(o[f])
        return row
      })
    return NextResponse.json({ category, provider: providerUsed, rows })
  } catch (e: any) {
    console.error('[legacy/extract]', e)
    const msg = String(e?.message || '')
    // Classify an auth/key failure so the admin knows the fix is the key, not the scan.
    if (/\b(401|403)\b/.test(msg) || /incorrect api key|invalid api key|unauthor|authentication/i.test(msg)) {
      return NextResponse.json({ error: 'The AI service rejected the configured key. Check XAI_API_KEY, or add an ANTHROPIC_API_KEY to use Claude.' }, { status: 503 })
    }
    return NextResponse.json({ error: msg || 'Extraction failed' }, { status: 500 })
  }
}
