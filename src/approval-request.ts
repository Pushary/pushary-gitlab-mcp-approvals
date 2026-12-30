import { createHmac, timingSafeEqual } from 'node:crypto'

export const TIMESTAMP_HEADER = 'x-gitlab-mcp-timestamp'
export const SIGNATURE_HEADER = 'x-gitlab-mcp-signature'
export const LONGEST_WAIT_MS = 600_000
export const ACCEPTED_CLOCK_DIFFERENCE_MS = 60_000

export interface ApprovalRequest {
  readonly requestId: string
  readonly toolName: string
  readonly maskedArguments: Readonly<Record<string, unknown>>
  readonly projectId: string | null
  readonly groupId: string | null
  readonly actor: string | null
  readonly expiresAt: number
}

export interface SignedDelivery {
  readonly timestamp: string
  readonly signature: string
  readonly body: string
}

export type RequestReading =
  | { readonly kind: 'accepted'; readonly request: ApprovalRequest }
  | { readonly kind: 'unsigned' }
  | { readonly kind: 'stale' }
  | { readonly kind: 'malformed' }

export const signatureOf = (secret: string, timestamp: string, body: string): string =>
  `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`

const isSignedWith = (secret: string, delivery: SignedDelivery): boolean => {
  const expected = Buffer.from(signatureOf(secret, delivery.timestamp, delivery.body))
  const received = Buffer.from(delivery.signature)
  return received.length === expected.length && timingSafeEqual(received, expected)
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

export const parsedJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const approvalRequestOf = (value: unknown, now: number): ApprovalRequest | null => {
  if (!isRecord(value)) return null
  const { request_id: requestId, tool_name: toolName, masked_args: maskedArguments, project_id: projectId, group_id: groupId, actor, expires_at: expiry } = value
  if (!isNonEmptyString(requestId) || !isNonEmptyString(toolName) || !isRecord(maskedArguments)) return null
  if (!isTextOrNull(projectId) || !isTextOrNull(groupId) || !isTextOrNull(actor) || !isNonEmptyString(expiry)) return null
  const expiresAt = Date.parse(expiry)
  if (!Number.isFinite(expiresAt)) return null
  return { requestId, toolName, maskedArguments, projectId, groupId, actor, expiresAt: Math.min(expiresAt, now + LONGEST_WAIT_MS) }
}

export const readApprovalRequest = (secret: string, delivery: SignedDelivery, now: number): RequestReading => {
  if (!isSignedWith(secret, delivery)) return { kind: 'unsigned' }
  const sentAt = Date.parse(delivery.timestamp)
  if (!Number.isFinite(sentAt) || Math.abs(now - sentAt) > ACCEPTED_CLOCK_DIFFERENCE_MS) return { kind: 'stale' }
  const request = approvalRequestOf(parsedJson(delivery.body), now)
  if (request === null) return { kind: 'malformed' }
  return request.expiresAt <= now ? { kind: 'stale' } : { kind: 'accepted', request }
}
