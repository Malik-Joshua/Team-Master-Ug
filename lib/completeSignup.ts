import { createClient as createServiceClient } from '@supabase/supabase-js'
import { checkRoleLimit, getRoleLimitErrorMessage, ROLE_LIMITS, type Role } from '@/lib/role-limits'

export interface CompleteSignupResult {
  ok: boolean
  status: number
  body: Record<string, any>
}

/**
 * Turns a confirmed user's pending_signups row into a real user_profiles row
 * (plus a players row for player signups). Shared by:
 *   - POST /api/auth/complete-signup  (called on first login after confirming)
 *   - GET  /auth/confirm              (the email-link callback)
 * so both paths create the profile identically.
 *
 * `userId` must be an auth.users id that is already email-confirmed. Everything
 * runs through the service role, so the caller only needs to have verified who
 * the user is (an authenticated session, or a just-verified email OTP).
 */
export async function completePendingSignup(userId: string): Promise<CompleteSignupResult> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !supabaseServiceKey) {
    return { ok: false, status: 500, body: { error: 'Server configuration error' } }
  }

  const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // Already has a profile? Nothing to do.
  const { data: existingProfile } = await supabaseAdmin
    .from('user_profiles')
    .select('id')
    .eq('user_id', userId)
    .maybeSingle()

  if (existingProfile) {
    return { ok: true, status: 200, body: { success: true, message: 'Profile already exists', hasProfile: true } }
  }

  // Pending signup data saved during the wizard.
  const { data: pendingSignup, error: pendingError } = await supabaseAdmin
    .from('pending_signups')
    .select('*')
    .eq('user_id', userId)
    .single()

  if (pendingError || !pendingSignup) {
    return {
      ok: false,
      status: 404,
      body: { error: 'No pending signup found. Please complete the signup process.', hasProfile: false, needsSignup: true },
    }
  }

  // Expired? Clean it up and ask them to sign up again.
  if (new Date(pendingSignup.expires_at) < new Date()) {
    await supabaseAdmin.from('pending_signups').delete().eq('id', pendingSignup.id)
    return {
      ok: false,
      status: 400,
      body: { error: 'Your signup has expired. Please sign up again.', hasProfile: false, needsSignup: true },
    }
  }

  const { name, email, phone, role, position, linked_player_email, birth_date, gender } = pendingSignup

  if (!Object.keys(ROLE_LIMITS).includes(role)) {
    return { ok: false, status: 400, body: { error: `Invalid role: ${role}` } }
  }

  // Enforce the per-role seat limit.
  const { count: currentRoleCount, error: countError } = await supabaseAdmin
    .from('user_profiles')
    .select('*', { count: 'exact', head: true })
    .eq('role', role)

  if (countError) {
    console.error(`Error counting ${role}:`, countError)
    return { ok: false, status: 500, body: { error: 'Failed to check role limit' } }
  }

  const limitCheck = checkRoleLimit(currentRoleCount || 0, role as Role)
  if (!limitCheck.canAdd) {
    await supabaseAdmin.from('pending_signups').delete().eq('id', pendingSignup.id)
    return {
      ok: false,
      status: 403,
      body: {
        error: getRoleLimitErrorMessage(role as Role, currentRoleCount || 0),
        limit: limitCheck.limit,
        current: currentRoleCount || 0,
        remaining: limitCheck.remaining,
      },
    }
  }

  // club_captain accounts link to an existing player account.
  let linkedPlayerId: string | null = null
  if (role === 'club_captain' && linked_player_email) {
    const { data: linkedPlayerProfile, error: linkedPlayerError } = await supabaseAdmin
      .from('user_profiles')
      .select('user_id, role')
      .eq('email', linked_player_email)
      .eq('role', 'player')
      .single()

    if (linkedPlayerError || !linkedPlayerProfile) {
      await supabaseAdmin.from('pending_signups').delete().eq('id', pendingSignup.id)
      return {
        ok: false,
        status: 400,
        body: { error: `No player account found with email ${linked_player_email}. Please ensure you have a player account first.` },
      }
    }
    linkedPlayerId = linkedPlayerProfile.user_id
  }

  // The auth user must exist and be confirmed before we create the profile
  // (prevents foreign-key violations against auth.users).
  const { data: authUserCheck, error: authCheckError } = await supabaseAdmin.auth.admin.getUserById(userId)
  if (authCheckError || !authUserCheck?.user) {
    console.error('User not found in auth.users:', authCheckError)
    return {
      ok: false,
      status: 400,
      body: { error: 'User account not fully activated. Please confirm your email and try logging in again.', needsEmailConfirmation: true },
    }
  }
  if (!authUserCheck.user.email_confirmed_at) {
    return {
      ok: false,
      status: 400,
      body: { error: 'Please confirm your email address before completing signup.', needsEmailConfirmation: true },
    }
  }

  const rolePrefixes: Record<string, string> = {
    player: 'PLR', coach: 'COA', admin: 'ADM', data_admin: 'TMA', finance_admin: 'FNA', physio: 'PHY', club_captain: 'CAP',
  }
  const prefix = rolePrefixes[role] || 'USR'
  const uniqueId = `${prefix}${Date.now()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`

  const profileRow: Record<string, any> = {
    user_id: userId,
    unique_id: uniqueId,
    name,
    email,
    phone: phone || null,
    role: role as Role,
    status: 'active',
    linked_player_id: linkedPlayerId || null,
    birth_date: birth_date || null,
    ...(gender === 'male' || gender === 'female' ? { gender } : {}),
  }
  let { data: profileData, error: profileError } = await supabaseAdmin
    .from('user_profiles')
    .insert(profileRow)
    .select()
    .single()
  // Retry without gender if migration 066 hasn't added the column yet.
  if (profileError && (profileError.code === '42703' || /gender/.test(profileError.message || ''))) {
    const { gender: _g, ...noGender } = profileRow
    ;({ data: profileData, error: profileError } = await supabaseAdmin.from('user_profiles').insert(noGender).select().single())
  }

  if (profileError) {
    console.error('Error creating profile:', profileError)
    if (profileError.code === '23503' || profileError.message?.includes('foreign key')) {
      return {
        ok: false,
        status: 400,
        body: { error: 'User account not fully ready. Please wait a moment and try logging in again.', needsRetry: true },
      }
    }
    return { ok: false, status: 400, body: { error: `Failed to create profile: ${profileError.message}` } }
  }

  // Player signups also get a players row.
  let playerRecord = null
  if (role === 'player' && position) {
    const category = position.includes('prop') || position.includes('hooker') || position.includes('lock') || position.includes('flanker') || position.includes('8th') ? 'forwards' : 'backs'
    const { data: playerData, error: playerError } = await supabaseAdmin
      .from('players')
      .insert({ user_id: userId, position, category })
      .select()
      .single()
    if (playerError) {
      console.error('Error creating player record:', playerError) // non-fatal — can be added later
    } else {
      playerRecord = playerData
    }
  }

  await supabaseAdmin.from('pending_signups').delete().eq('id', pendingSignup.id)

  return {
    ok: true,
    status: 200,
    body: {
      success: true,
      message: 'Profile created successfully',
      data: {
        profile: profileData,
        player: playerRecord,
        roleLimit: {
          current: (currentRoleCount || 0) + 1,
          limit: limitCheck.limit,
          remaining: limitCheck.remaining - 1,
        },
      },
    },
  }
}
