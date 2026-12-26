import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createServiceClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

// Update user's own profile
export async function PATCH(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()

    if (authError || !authUser) {
      return NextResponse.json(
        { error: 'Authentication required' },
        { status: 401 }
      )
    }

    const body = await request.json()
    const {
      name, phone, emergency_contact, emergency_phone, birth_date,
      // Registration fields (requirement 4) — ID number + guardian contact.
      id_number, guardian_name, guardian_relationship, guardian_phone, guardian_email,
    } = body

    // Use service role to bypass RLS for profile updates
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

    if (!supabaseUrl || !supabaseServiceKey) {
      return NextResponse.json(
        { error: 'Server configuration error' },
        { status: 500 }
      )
    }

    const supabaseAdmin = createServiceClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    })

    // Legacy fields via the stored procedure first (it bypasses schema cache
    // for birth_date). Best-effort — the direct update below is authoritative
    // and also carries the newer registration columns the RPC doesn't know.
    try {
      await supabaseAdmin.rpc('update_user_profile', {
        p_user_id: authUser.id,
        p_name: name !== undefined ? name : null,
        p_phone: phone !== undefined ? phone : null,
        p_emergency_contact: emergency_contact !== undefined ? emergency_contact : null,
        p_emergency_phone: emergency_phone !== undefined ? emergency_phone : null,
        p_birth_date: birth_date !== undefined ? (birth_date || null) : null,
      })
    } catch { /* best-effort; direct update below is authoritative */ }

    // Build update data object (only include provided fields)
    const updateData: any = {}
    if (name !== undefined) updateData.name = name
    if (phone !== undefined) updateData.phone = phone || null
    if (emergency_contact !== undefined) updateData.emergency_contact = emergency_contact || null
    if (emergency_phone !== undefined) updateData.emergency_phone = emergency_phone || null
    if (birth_date !== undefined) updateData.birth_date = birth_date || null

    // Update user profile (base fields)
    const { data: updatedProfile, error: updateError } = await supabaseAdmin
      .from('user_profiles')
      .update(updateData)
      .eq('user_id', authUser.id)
      .select()
      .single()

    if (updateError) {
      // If we get a schema cache error, provide helpful message
      if (updateError.message?.includes('birth_date') && updateError.message?.includes('schema cache')) {
        return NextResponse.json(
          {
            error: 'Schema cache error. Please run migration 032_ensure_birth_date_column.sql and 033_create_update_profile_function.sql in Supabase SQL Editor, then try again.',
            details: updateError.message
          },
          { status: 500 }
        )
      }

      console.error('Error updating profile:', updateError)
      return NextResponse.json(
        { error: `Failed to update profile: ${updateError.message}` },
        { status: 500 }
      )
    }

    // Registration fields (migration 073) — separate best-effort update so that
    // base profile saves keep working even before 073 is run.
    const regData: any = {}
    if (id_number !== undefined) regData.id_number = id_number || null
    if (guardian_name !== undefined) regData.guardian_name = guardian_name || null
    if (guardian_relationship !== undefined) regData.guardian_relationship = guardian_relationship || null
    if (guardian_phone !== undefined) regData.guardian_phone = guardian_phone || null
    if (guardian_email !== undefined) regData.guardian_email = guardian_email || null

    let data = updatedProfile
    let registrationMigrationRequired = false
    if (Object.keys(regData).length > 0) {
      const { data: regProfile, error: regError } = await supabaseAdmin
        .from('user_profiles')
        .update(regData)
        .eq('user_id', authUser.id)
        .select()
        .single()
      if (regError) {
        if (/id_number|guardian_|schema cache/.test(regError.message || '')) {
          registrationMigrationRequired = true // 073 not run yet — base save already succeeded
        } else {
          return NextResponse.json({ error: `Failed to update registration details: ${regError.message}` }, { status: 500 })
        }
      } else if (regProfile) {
        data = regProfile
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Profile updated successfully',
      data,
      ...(registrationMigrationRequired ? { registrationMigrationRequired } : {}),
    })
  } catch (error: any) {
    console.error('Error updating profile:', error)
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    )
  }
}
