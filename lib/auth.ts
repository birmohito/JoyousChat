import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cookies } from 'next/headers'
import { db } from '@/lib/db'
import { account, session as sessionTable, user } from '@/lib/db/schema'
import { and, eq, gte } from 'drizzle-orm'

const SESSION_COOKIE_NAME = 'joyous_chat_session'
const SESSION_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>
const KEY_LENGTH = 64

// Stored as "scrypt:<salt hex>:<hash hex>": salted and slow to brute-force, unlike a plain SHA-256.
async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const hash = await scrypt(password, salt, KEY_LENGTH)
  return ['scrypt', salt.toString('hex'), hash.toString('hex')].join(':')
}

async function verifyPassword(password: string, stored: string) {
  const [scheme, saltHex, hashHex] = stored.split(':')
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

async function getSessionToken() {
  const cookieStore = await cookies()
  return cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null
}

async function getSession() {
  const token = await getSessionToken()
  if (!token) return null

  try {
    const rows = await db
      .select({ id: user.id, name: user.name, email: user.email })
      .from(sessionTable)
      .innerJoin(user, eq(user.id, sessionTable.userId))
      .where(and(eq(sessionTable.token, token), gte(sessionTable.expiresAt, new Date())))
      .limit(1)

    const currentUser = rows[0]
    return currentUser ? { user: currentUser } : null
  } catch (error) {
    // Treat a database outage as "signed out" instead of crashing every page.
    console.error('[auth] getSession failed:', error instanceof Error ? error.message : error)
    return null
  }
}

async function deleteSession(token: string) {
  await db.delete(sessionTable).where(eq(sessionTable.token, token))
}

async function createSession(userId: string) {
  const token = crypto.randomUUID()
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000)
  await db.insert(sessionTable).values({
    id: crypto.randomUUID(),
    userId,
    token,
    expiresAt,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  return token
}

async function signUpUser(name: string, rawEmail: string, password: string) {
  const email = rawEmail.trim().toLowerCase()
  const existingUser = await db
    .select()
    .from(user)
    .where(eq(user.email, email))
    .limit(1)

  if (existingUser.length > 0) {
    throw new Error('An account with this email already exists.')
  }

  const hashedPassword = await hashPassword(password)
  const userId = crypto.randomUUID()

  await db.insert(user).values({
    id: userId,
    name,
    email,
    createdAt: new Date(),
    updatedAt: new Date(),
  })

  await db.insert(account).values({
    id: crypto.randomUUID(),
    accountId: email,
    providerId: 'credentials',
    userId,
    password: hashedPassword,
    createdAt: new Date(),
    updatedAt: new Date(),
  })

  return { userId, token: await createSession(userId) }
}

async function signInUser(rawEmail: string, password: string) {
  const email = rawEmail.trim().toLowerCase()
  const accounts = await db
    .select()
    .from(account)
    .where(
      and(
        eq(account.accountId, email),
        eq(account.providerId, 'credentials'),
      ),
    )
    .limit(1)

  const accountRecord = accounts[0]
  if (!accountRecord) {
    throw new Error('Invalid email or password.')
  }

  const passwordMatches = await verifyPassword(password, accountRecord.password ?? '')
  if (!passwordMatches) {
    throw new Error('Invalid email or password.')
  }

  return { userId: accountRecord.userId, token: await createSession(accountRecord.userId) }
}

export const auth = {
  api: {
    getSession,
  },
  deleteSession,
  signUpUser,
  signInUser,
}

export const authCookieName = SESSION_COOKIE_NAME
export const authCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_MAX_AGE,
}
