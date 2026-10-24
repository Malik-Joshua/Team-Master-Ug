import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { completePendingSignup } from '@/lib/completeSignup'

export const dynamic = 'force-dynamic'

// Called when a user logs in after email confirmation. It checks for pending
// signup data and creates the profile. The heavy lifting lives in the shared
// completePendingSignup() helper so the /auth/confirm email-link callback
// creates profiles identically.
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser()

    if (authError || !authUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const result = await completePendingSignup(authUser.id)
    return NextResponse.json(result.body, { status: result.status })
  } catch (error: any) {
    console.error('Complete signup API error:', error)
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    )
  }
}
