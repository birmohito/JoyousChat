import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getPlanProgress, getQuestionnaireResponses } from '@/app/actions/journal'
import QuestionnairePage from '@/components/questionnaire/questionnaire-page'
import type { QuestionnaireResponses } from '@/lib/questionnaire'

export const metadata = {
  title: 'Journaling Preferences — Joyous Chat',
}

export default async function Page({ searchParams }: { searchParams: Promise<{ checkin?: string }> }) {
  const session = await auth.api.getSession()
  const { checkin } = await searchParams
  const userName = session?.user?.name ?? 'Guest'

  // The 30-day check-in starts from the person's current answers, and only opens when it is due.
  if (checkin && session) {
    if (!(await getPlanProgress())?.checkinDue) redirect('/archive')
    const latest = await getQuestionnaireResponses()
    const answers = (latest?.responses as QuestionnaireResponses | undefined) ?? undefined
    if (answers) return <QuestionnairePage userName={userName} mode="checkin" initialAnswers={answers} />
  }
  return <QuestionnairePage userName={userName} />
}
