import type { Answer } from './pushary-questions.js'
import { oneLine } from './visible-text.js'

export type ApprovalReply =
  | { readonly status: 'approved'; readonly approver: string }
  | { readonly status: 'denied'; readonly reason: string; readonly approver?: string }

export const UNNAMED_APPROVER = 'Pushary'
const PERSON_NAME_MAX = 80

const approverOf = (person: string | null): string =>
  person === null ? UNNAMED_APPROVER : `${oneLine(person, PERSON_NAME_MAX)} via ${UNNAMED_APPROVER}`

const denied = (reason: string): ApprovalReply => ({ status: 'denied', reason })

export const TOO_LONG_REPLY = denied('The request is too long to show in full, so nobody was asked')

export const approvalReplyOf = (answer: Answer): ApprovalReply => {
  switch (answer.kind) {
    case 'approved': return { status: 'approved', approver: approverOf(answer.person) }
    case 'denied': return { status: 'denied', reason: 'The person said no', approver: approverOf(answer.person) }
    case 'unanswered': return denied('Nobody answered in time')
    case 'closed': return denied('The question was closed before anybody said yes')
    case 'caller_left': return denied('The agent stopped waiting')
    case 'answered_in_agent': return denied('Pushary is set to take answers in the agent only, so nobody can approve this from the phone')
    case 'not_asked': return denied(answer.status === null ? 'Pushary could not be reached in time, so nothing was approved' : `Pushary did not accept the question (HTTP ${answer.status}), so nothing was approved`)
    case 'unreadable': return denied(`The answer could not be read (HTTP ${answer.status})`)
  }
}
