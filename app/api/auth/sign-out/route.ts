import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { auth, authCookieName } from '@/lib/auth'

export async function POST() {
  const token = (await cookies()).get(authCookieName)?.value
  if (token) {
    try {
      await auth.deleteSession(token)
    } catch (error) {
      console.error('[auth] sign-out could not delete session:', error instanceof Error ? error.message : error)
    }
  }

  const response = NextResponse.json({ success: true })
  response.cookies.set({ name: authCookieName, value: '', maxAge: 0, path: '/' })
  return response
}
