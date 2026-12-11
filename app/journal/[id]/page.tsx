import { auth } from '@/lib/auth'
import { notFound } from 'next/navigation'
import { getJournalEntry } from '@/app/actions/journal'
import JournalChat from '@/components/journal/journal-chat'

export const metadata = {
  title: 'Journal — Joyous Chat',
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession()
  const { id } = await params
  const entry = await getJournalEntry(id)
  if (!entry) notFound()

  return <JournalChat entry={entry} userName={session?.user?.name ?? 'Guest'} />
}
