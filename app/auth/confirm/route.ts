import { type EmailOtpType } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { completePendingSignup } from '@/lib/completeSignup'

export const dynamic = 'force-dynamic'

/**
 * GET /auth/confirm
 *
 * Email-confirmation callback for the SSR (cookie/PKCE) auth flow. The "Confirm
 * sign up" email links here with a one-time token:
 *
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup&next=/onboarding
 *
 * We verify the token (which signs the user in by setting the session cookies),
 * turn their pending_signups row into a real profile, then redirect straight to
 * club setup — so clicking the link lands them in onboarding with no second
 * password prompt.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const token_hash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null
  // Where to land once confirmed. Only allow in-app paths (no open redirects).
  const nextParam = searchParams.get('next') || '/onboarding'
  const next = nextParam.startsWith('/') ? nextParam : '/onboarding'

  if (!token_hash || !type) {
    return NextResponse.redirect(`${origin}/login?error=invalid_confirmation_link`)
  }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash })

  if (error || !data.user) {
    console.error('[auth/confirm] verifyOtp failed:', error?.message)
    // Link expired or already used — send them to sign in (their account is
    // confirmed if they clicked a valid-but-reused link, so sign-in still works).
    return NextResponse.redirect(`${origin}/login?error=confirmation_failed`)
  }

  // Session cookies are set now. Create the profile from the pending signup so
  // onboarding has everything it needs.
  const result = await completePendingSignup(data.user.id)

  if (!result.ok && result.body?.needsSignup) {
    // Confirmed, but the wizard data is gone (expired/cleared) — restart signup.
    return NextResponse.redirect(`${origin}/login?error=signup_incomplete`)
  }

  return NextResponse.redirect(`${origin}${next}`)
}
