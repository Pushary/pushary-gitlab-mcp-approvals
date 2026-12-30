export interface Settings {
  readonly apiKey: string
  readonly baseUrl: string
  readonly secret: string
  readonly host: string
  readonly port: number
}

export type SettingsReading =
  | { readonly kind: 'ready'; readonly settings: Settings }
  | { readonly kind: 'incomplete'; readonly problems: readonly string[] }

export const SHORTEST_SECRET = 16
const DEFAULT_BASE_URL = 'https://pushary.com'
const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 8787
const API_KEY = /^pk_[a-f0-9]+\.[a-f0-9]+$/
const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

const baseUrlOf = (value: string): string | null => {
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  const isProtected = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.includes(url.hostname))
  return isProtected && !url.username && !url.password ? url.origin : null
}

const portOf = (value: string): number | null => {
  const port = /^\d{1,5}$/.test(value) ? Number(value) : Number.NaN
  return port >= 1 && port <= 65_535 ? port : null
}

export const readSettings = (environment: Readonly<Record<string, string | undefined>>): SettingsReading => {
  const apiKey = environment.PUSHARY_API_KEY?.trim() ?? ''
  const secret = environment.GITLAB_APPROVAL_WEBHOOK_SECRET ?? ''
  const baseUrl = baseUrlOf(environment.PUSHARY_BASE_URL?.trim() || DEFAULT_BASE_URL)
  const port = portOf(environment.PORT?.trim() || String(DEFAULT_PORT))
  const problems = [
    ...(API_KEY.test(apiKey) ? [] : ['PUSHARY_API_KEY is missing or not a full key. It looks like pk_xxx.xxx.']),
    ...(secret.length >= SHORTEST_SECRET ? [] : [`GITLAB_APPROVAL_WEBHOOK_SECRET needs at least ${SHORTEST_SECRET} characters. Use the same value for GitLab MCP.`]),
    ...(secret === secret.trim() ? [] : ['GITLAB_APPROVAL_WEBHOOK_SECRET starts or ends with a space or a line break. Remove it.']),
    ...(baseUrl === null ? ['PUSHARY_BASE_URL must use https.'] : []),
    ...(port === null ? ['PORT must be a number from 1 to 65535.'] : []),
  ]
  if (problems.length > 0 || baseUrl === null || port === null) return { kind: 'incomplete', problems }
  return { kind: 'ready', settings: { apiKey, baseUrl, secret, port, host: environment.HOST?.trim() || DEFAULT_HOST } }
}
