import { isRecord, parsedJson } from './approval-request.js'
import type { ApprovalQuestion } from './approval-question.js'

const ASK_PATH = '/api/v1/server/ask'
const CREATE_LIMIT_MS = 30_000
const LONGEST_POLL_MS = 25_000
const POLL_GRACE_MS = 5_000
const CANCEL_LIMIT_MS = 2_000
const FINAL_READ_LIMIT_MS = 1_800
const FIRST_RETRY_MS = 1_000
const LONGEST_RETRY_MS = 8_000
const APPROVE_ANSWER = 'yes'
const MODES_ANSWERED_IN_THE_AGENT: readonly unknown[] = ['terminal_only', 'notify_only']
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 425, 429, 500, 502, 503, 504])

export type Answer =
  | { readonly kind: 'approved'; readonly person: string | null }
  | { readonly kind: 'denied'; readonly person: string | null }
  | { readonly kind: 'unanswered' }
  | { readonly kind: 'closed' }
  | { readonly kind: 'caller_left' }
  | { readonly kind: 'answered_in_agent' }
  | { readonly kind: 'not_asked'; readonly status: number | null }
  | { readonly kind: 'unreadable'; readonly status: number }

export interface AskOptions {
  readonly deadline: number
  readonly callerLeft: AbortSignal
}

export type AskPerson = (question: ApprovalQuestion, options: AskOptions) => Promise<Answer>

export interface PusharyConnection {
  readonly apiKey: string
  readonly baseUrl: string
}

interface Reply {
  readonly status: number
  readonly body: unknown
}

type QuestionState = Extract<Answer, { kind: 'approved' | 'denied' | 'closed' }> | { readonly kind: 'pending' }

const personOf = (answeredBy: unknown): string | null =>
  isRecord(answeredBy) && typeof answeredBy.name === 'string' && answeredBy.name.trim().length > 0 ? answeredBy.name : null

const questionStateOf = (body: unknown): QuestionState => {
  if (!isRecord(body)) return { kind: 'pending' }
  if (body.handoffAction === 'stop') return { kind: 'closed' }
  if (body.status === 'answered' && body.answered === true) return { kind: body.value === APPROVE_ANSWER ? 'approved' : 'denied', person: personOf(body.answeredBy) }
  return body.status === 'pending' ? { kind: 'pending' } : { kind: 'closed' }
}

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
  if (signal.aborted) return resolve()
  const finish = (): void => {
    clearTimeout(timer)
    signal.removeEventListener('abort', finish)
    resolve()
  }
  const timer = setTimeout(finish, ms)
  signal.addEventListener('abort', finish, { once: true })
})

export const pusharyQuestions = ({ apiKey, baseUrl }: PusharyConnection): AskPerson => {
  const send = async (method: string, path: string, limitMs: number, body?: ApprovalQuestion, callerLeft?: AbortSignal): Promise<Reply | null> => {
    const limit = AbortSignal.timeout(Math.max(1, limitMs))
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        redirect: 'error',
        headers: { authorization: `Bearer ${apiKey}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: callerLeft ? AbortSignal.any([limit, callerLeft]) : limit,
      })
      return { status: response.status, body: parsedJson(await response.text()) }
    } catch {
      return null
    }
  }

  const answerGivenDuringCancel = async (path: string): Promise<QuestionState> => {
    const cancelled = await send('DELETE', path, CANCEL_LIMIT_MS)
    if (isRecord(cancelled?.body) && cancelled.body.cancelled === true) return { kind: 'pending' }
    const read = await send('GET', path, FINAL_READ_LIMIT_MS)
    return read?.status === 200 ? questionStateOf(read.body) : { kind: 'pending' }
  }

  const waitForAnswer = async (path: string, { deadline, callerLeft }: AskOptions): Promise<Answer> => {
    let retryMs = FIRST_RETRY_MS
    while (!callerLeft.aborted && Date.now() < deadline) {
      const waitMs = Math.min(LONGEST_POLL_MS, deadline - Date.now())
      const reply = await send('GET', `${path}?wait=${Math.max(1, Math.floor(waitMs / 1000))}`, Math.min(waitMs + POLL_GRACE_MS, deadline - Date.now()), undefined, callerLeft)
      if (reply?.status === 200 && isRecord(reply.body)) {
        const state = questionStateOf(reply.body)
        if (state.kind !== 'pending') return state
        retryMs = FIRST_RETRY_MS
        await pause(Math.min(FIRST_RETRY_MS, Math.max(0, deadline - Date.now())), callerLeft)
        continue
      }
      if (reply !== null && reply.status !== 200 && !RETRYABLE_STATUSES.has(reply.status)) {
        await send('DELETE', path, CANCEL_LIMIT_MS)
        return { kind: 'unreadable', status: reply.status }
      }
      await pause(Math.min(retryMs, Math.max(0, deadline - Date.now())), callerLeft)
      retryMs = Math.min(retryMs * 2, LONGEST_RETRY_MS)
    }
    const late = await answerGivenDuringCancel(path)
    if (callerLeft.aborted) return { kind: 'caller_left' }
    return late.kind === 'pending' ? { kind: 'unanswered' } : late
  }

  return async (question, options) => {
    const created = await send('POST', ASK_PATH, Math.min(CREATE_LIMIT_MS, options.deadline - Date.now()), question)
    if (created === null || created.status !== 200 || !isRecord(created.body)) return { kind: 'not_asked', status: created?.status ?? null }
    const state = questionStateOf(created.body)
    if (state.kind !== 'pending') return state
    const { correlationId } = created.body
    if (typeof correlationId !== 'string' || correlationId.length === 0) return { kind: 'not_asked', status: created.status }
    const path = `${ASK_PATH}/${encodeURIComponent(correlationId)}`
    if (MODES_ANSWERED_IN_THE_AGENT.includes(created.body.mode)) {
      await send('DELETE', path, CANCEL_LIMIT_MS)
      return { kind: 'answered_in_agent' }
    }
    return waitForAnswer(path, options)
  }
}
