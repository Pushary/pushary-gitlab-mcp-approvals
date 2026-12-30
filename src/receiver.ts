import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { approvalQuestionOf } from './approval-question.js'
import { ACCEPTED_CLOCK_DIFFERENCE_MS, readApprovalRequest, SIGNATURE_HEADER, TIMESTAMP_HEADER, type ApprovalRequest } from './approval-request.js'
import { approvalReplyOf, TOO_LONG_REPLY, type ApprovalReply } from './approval-reply.js'
import type { AskPerson } from './pushary-questions.js'

export const APPROVAL_PATH = '/approve'
export const KEEP_ALIVE_MS = 15_000
export const ANSWER_MARGIN_MS = 4_000
const LARGEST_BODY_BYTES = 256 * 1024
const REMEMBER_REQUEST_MS = 2 * ACCEPTED_CLOCK_DIFFERENCE_MS

export interface ReceiverLogEntry {
  readonly event: 'refused' | 'asked' | 'finished' | 'failed'
  readonly requestId?: string
  readonly tool?: string
  readonly outcome?: string
}

export interface ReceiverOptions {
  readonly secret: string
  readonly askPerson: AskPerson
  readonly log: (entry: ReceiverLogEntry) => void
  readonly keepAliveMs?: number
}

const headerOf = (request: IncomingMessage, name: string): string => {
  const value = request.headers[name]
  return typeof value === 'string' ? value : ''
}

const bodyOf = (request: IncomingMessage): Promise<string | null> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = []
  let size = 0
  const collect = (chunk: Buffer): void => {
    size += chunk.length
    if (size > LARGEST_BODY_BYTES) {
      request.off('data', collect)
      request.pause()
      resolve(null)
      return
    }
    chunks.push(chunk)
  }
  request.on('data', collect)
  request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  request.on('error', reject)
})

const seenRequests = (): ((id: string, now: number) => boolean) => {
  const seen = new Map<string, number>()
  return (id, now) => {
    for (const [known, forgetAt] of seen) if (forgetAt <= now) seen.delete(known)
    if (seen.has(id)) return true
    seen.set(id, now + REMEMBER_REQUEST_MS)
    return false
  }
}

const heldOpen = (response: ServerResponse, keepAliveMs: number): ((reply: ApprovalReply) => void) => {
  response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  response.write(' ')
  const beat = setInterval(() => response.write(' '), keepAliveMs)
  response.on('close', () => clearInterval(beat))
  return reply => {
    clearInterval(beat)
    if (!response.destroyed) response.end(JSON.stringify(reply))
  }
}

const leavingSignal = (response: ServerResponse): AbortSignal => {
  const left = new AbortController()
  response.on('close', () => { if (!response.writableFinished) left.abort() })
  return left.signal
}

export const createReceiver = ({ secret, askPerson, log, keepAliveMs = KEEP_ALIVE_MS }: ReceiverOptions): Server => {
  const wasSeen = seenRequests()

  const refuse = (response: ServerResponse, status: number, outcome: string): void => {
    log({ event: 'refused', outcome })
    response.writeHead(status, { connection: 'close' }).end()
  }

  const decide = async (request: ApprovalRequest, callerLeft: AbortSignal): Promise<ApprovalReply> => {
    const reading = approvalQuestionOf(request)
    if (reading.kind === 'too_long') return TOO_LONG_REPLY
    return approvalReplyOf(await askPerson(reading.question, { deadline: request.expiresAt - ANSWER_MARGIN_MS, callerLeft }))
  }

  const receive = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (request.url !== APPROVAL_PATH) return refuse(response, 404, 'unknown_path')
    if (request.method !== 'POST') return refuse(response, 405, 'wrong_method')
    const body = await bodyOf(request)
    if (body === null) return refuse(response, 413, 'too_large')
    const now = Date.now()
    const reading = readApprovalRequest(secret, { timestamp: headerOf(request, TIMESTAMP_HEADER), signature: headerOf(request, SIGNATURE_HEADER), body }, now)
    if (reading.kind !== 'accepted') return refuse(response, reading.kind === 'malformed' ? 400 : 401, reading.kind)
    const approval = reading.request
    if (wasSeen(approval.requestId, now)) return refuse(response, 409, 'repeated')

    const callerLeft = leavingSignal(response)
    const finish = heldOpen(response, keepAliveMs)
    const about = { requestId: approval.requestId, tool: approval.toolName }
    log({ event: 'asked', ...about })
    try {
      const reply = await decide(approval, callerLeft)
      finish(reply)
      log({ event: 'finished', ...about, outcome: reply.status === 'approved' ? reply.status : reply.reason })
    } catch {
      finish({ status: 'denied', reason: 'The receiver failed, so nothing was approved' })
      log({ event: 'failed', ...about })
    }
  }

  return createServer((request, response) => {
    receive(request, response).catch(() => {
      log({ event: 'failed' })
      response.destroy()
    })
  })
}
