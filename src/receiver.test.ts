import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { describe, test } from 'node:test'
import { signatureOf } from './approval-request.js'
import { pusharyQuestions } from './pushary-questions.js'
import { answered, pending, QUESTION_ID, startPusharyStub, type StubAnswer } from './pushary-stub.test.support.js'
import { createReceiver, type ReceiverLogEntry } from './receiver.js'

const SECRET = 'a-shared-secret-for-tests'
const KEY = 'pk_ab12.cd34'

interface Delivery { readonly body?: string; readonly timestamp?: string; readonly secret?: string; readonly path?: string; readonly method?: string; readonly signal?: AbortSignal }

const payload = (over: Record<string, unknown> = {}, lifetimeMs = 60_000): string => JSON.stringify({
  request_id: randomUUID(), tool_name: 'create_issue', masked_args: { project_id: '7', title: 'Release 4.2' }, project_id: '7', group_id: null, actor: null,
  timestamp: new Date().toISOString(), expires_at: new Date(Date.now() + lifetimeMs).toISOString(), ...over,
})

const rig = async (answer: StubAnswer, keepAliveMs?: number) => {
  const pushary = await startPusharyStub(answer)
  const entries: ReceiverLogEntry[] = []
  const server = createReceiver({ secret: SECRET, askPerson: pusharyQuestions({ apiKey: KEY, baseUrl: pushary.baseUrl }), log: entry => entries.push(entry), ...(keepAliveMs ? { keepAliveMs } : {}) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const deliver = ({ body = payload(), timestamp = new Date().toISOString(), secret = SECRET, path = '/approve', method = 'POST', signal }: Delivery = {}) =>
    fetch(`${base}${path}`, { method, ...(method === 'POST' ? { body } : {}), headers: { 'x-gitlab-mcp-timestamp': timestamp, 'x-gitlab-mcp-signature': signatureOf(secret, timestamp, body) }, ...(signal ? { signal } : {}) })
  return { pushary, entries, deliver, close: () => { server.closeAllConnections(); server.close(); pushary.close() } }
}

const answeringPoll = (value: string): StubAnswer => call => call.method === 'POST' ? pending : answered(value)
const outcomeOf = async (answer: StubAnswer, delivery?: Delivery) => {
  const it = await rig(answer)
  try {
    const response = await it.deliver(delivery)
    return { http: response.status, reply: (response.ok ? await response.json() : {}) as { readonly status?: string; readonly reason?: string; readonly approver?: string }, calls: it.pushary.calls, entries: it.entries }
  } finally { it.close() }
}

const until = async (condition: () => boolean): Promise<void> => {
  const giveUpAt = Date.now() + 5_000
  while (!condition()) {
    if (Date.now() > giveUpAt) assert.fail('The expected call never came')
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

describe('a person answers', () => {
  test('yes approves, and the question carries what is asked', async () => {
    const { reply, calls } = await outcomeOf(answeringPoll('yes'))
    assert.deepEqual(reply, { status: 'approved', approver: 'Pushary' })
    assert.equal(calls[0]?.authorization, `Bearer ${KEY}`)
    const asked = calls[0]?.body as Record<string, unknown>
    assert.equal(asked.question, 'Allow create_issue in project 7?\n\nproject_id: "7"\ntitle: "Release 4.2"')
    assert.equal(asked.toolName, 'gitlab-mcp.create_issue')
    assert.equal(asked.wait, false)
  })
  const answeredWith = (value: string, answeredBy: unknown): StubAnswer => call => call.method === 'POST' ? pending : answered(value, answeredBy)
  test('the name of the person goes to GitLab MCP, on a yes and on a no', async () => {
    const maria = { kind: 'member', name: 'Maria Lopez' }
    assert.deepEqual((await outcomeOf(answeredWith('yes', maria))).reply, { status: 'approved', approver: 'Maria Lopez via Pushary' })
    assert.deepEqual((await outcomeOf(answeredWith('no', maria))).reply, { status: 'denied', reason: 'The person said no', approver: 'Maria Lopez via Pushary' })
  })
  for (const answeredBy of [null, 'Maria', {}, { kind: 'member', name: null }, { name: 7 }, { name: ' ' }]) test(`${JSON.stringify(answeredBy)} is no name, and the yes still counts`, async () => {
    assert.deepEqual((await outcomeOf(answeredWith('yes', answeredBy))).reply, { status: 'approved', approver: 'Pushary' })
  })
  test('a name cannot add a line to the audit log or hide characters', async () => {
    const { reply } = await outcomeOf(answeredWith('yes', { name: `Maria\nroot\u202E${'x'.repeat(200)}` }))
    assert.match(reply.approver ?? '', /^Maria root\\u\{202E\}x+… via Pushary$/)
    assert.equal(Array.from(reply.approver ?? '').length, 80 + ' via Pushary'.length)
  })
  for (const value of ['no', 'Yes', 'yes please', '', 'approved']) test(`the answer ${JSON.stringify(value)} is a denial`, async () => {
    assert.equal((await outcomeOf(answeringPoll(value))).reply.status, 'denied')
  })
})

describe('no yes means no', () => {
  for (const status of ['cancelled', 'expired', 'stopped', 'unavailable', 'something_new']) test(`a question that is ${status} is denied`, async () => {
    assert.equal((await outcomeOf(call => call.method === 'POST' ? pending : { status: 200, body: { status, answered: false, value: null } })).reply.status, 'denied')
  })
  test('a stopped agent is denied even when the body says yes', async () => {
    const body = { status: 'answered', answered: true, value: 'yes', handoffAction: 'stop' }
    assert.equal((await outcomeOf(call => call.method === 'POST' ? pending : { status: 200, body })).reply.status, 'denied')
  })
  for (const status of [401, 402, 403, 429, 503]) test(`Pushary refusing the question with ${status} is denied and asked once`, async () => {
    const { reply, calls } = await outcomeOf(() => ({ status, body: { error: 'no' } }))
    assert.match(reply.reason ?? '', new RegExp(`HTTP ${status}`))
    assert.equal(calls.length, 1)
  })
  test('silence is denied before GitLab MCP gives up, and the question is cancelled', async () => {
    const started = Date.now()
    const { reply, calls } = await outcomeOf(call => call.method === 'DELETE' ? { status: 200, body: { status: 'cancelled', cancelled: true } } : pending, { body: payload({}, 6_000) })
    assert.equal(reply.reason, 'Nobody answered in time')
    assert.ok(Date.now() - started < 5_500)
    assert.equal(calls.at(-1)?.method, 'DELETE')
  })
  test('a yes that arrives as the question is cancelled still counts', async () => {
    const { reply } = await outcomeOf((call, earlier) => {
      if (call.method === 'DELETE') return { status: 200, body: { status: 'pending', cancelled: false } }
      return earlier.some(({ method }) => method === 'DELETE') ? answered('yes') : pending
    }, { body: payload({}, 6_000) })
    assert.equal(reply.status, 'approved')
  })
  test('a short outage while waiting does not lose the answer', async () => {
    const { reply } = await outcomeOf((call, earlier) => call.method === 'POST' ? pending : earlier.length < 2 ? { status: 503, body: {} } : answered('yes'))
    assert.equal(reply.status, 'approved')
  })
  test('a refused read while waiting is denied and closes the question', async () => {
    const { reply, calls } = await outcomeOf(call => call.method === 'POST' ? pending : { status: 403, body: {} })
    assert.match(reply.reason ?? '', /HTTP 403/)
    assert.equal(calls.at(-1)?.method, 'DELETE')
  })
  for (const mode of ['terminal_only', 'notify_only']) {
    test(`a workspace in ${mode} mode is denied at once and its question is closed`, async () => {
      const { reply, calls } = await outcomeOf(() => ({ status: 200, body: { correlationId: QUESTION_ID, status: 'pending', answered: false, mode } }))
      assert.equal(reply.status, 'denied')
      assert.match(reply.reason ?? '', /in the agent only/)
      assert.deepEqual(calls.map(({ method }) => method), ['POST', 'DELETE'])
    })
  }
})

describe('what is let in', () => {
  const refusedAs = async (http: number, delivery: Delivery) => {
    const { http: got, calls } = await outcomeOf(answeringPoll('yes'), delivery)
    assert.equal(got, http)
    assert.equal(calls.length, 0)
  }
  test('another secret', () => refusedAs(401, { secret: 'not-the-shared-secret' }))
  test('an old timestamp', () => refusedAs(401, { timestamp: new Date(Date.now() - 120_000).toISOString() }))
  test('a future timestamp', () => refusedAs(401, { timestamp: new Date(Date.now() + 120_000).toISOString() }))
  test('a timestamp that is not a date', () => refusedAs(401, { timestamp: 'now' }))
  test('an expired request', () => refusedAs(401, { body: payload({}, -1) }))
  test('text that is not JSON', () => refusedAs(400, { body: 'hello' }))
  test('a request with no tool name', () => refusedAs(400, { body: payload({ tool_name: '' }) }))
  test('arguments that are a list', () => refusedAs(400, { body: payload({ masked_args: [] }) }))
  test('a body over the limit', () => refusedAs(413, { body: payload({ masked_args: { text: 'x'.repeat(300_000) } }) }))
  test('another path', () => refusedAs(404, { path: '/' }))
  test('another method', () => refusedAs(405, { method: 'GET' }))
  test('the same request twice asks once', async () => {
    const it = await rig(answeringPoll('yes'))
    try {
      const body = payload()
      assert.equal((await it.deliver({ body })).status, 200)
      assert.equal((await it.deliver({ body })).status, 409)
      assert.equal(it.pushary.calls.filter(({ method }) => method === 'POST').length, 1)
    } finally { it.close() }
  })
})

test('the connection is kept busy while a person thinks', async () => {
  const it = await rig(async (call) => {
    if (call.method === 'POST') return pending
    await new Promise(resolve => setTimeout(resolve, 300))
    return answered('yes')
  }, 50)
  try {
    const text = await (await it.deliver()).text()
    assert.ok(text.length - text.trimStart().length >= 3)
    assert.equal(JSON.parse(text).status, 'approved')
  } finally { it.close() }
})

test('the question is cancelled when the agent leaves', async () => {
  const it = await rig(async call => {
    if (call.method === 'GET') await new Promise(resolve => setTimeout(resolve, 3_000))
    return pending
  })
  try {
    const leave = new AbortController()
    const response = await it.deliver({ signal: leave.signal })
    await until(() => it.pushary.calls.some(({ method }) => method === 'GET'))
    leave.abort()
    await response.text().catch(() => undefined)
    await until(() => it.pushary.calls.some(({ method, path }) => method === 'DELETE' && path.endsWith(QUESTION_ID)))
  } finally { it.close() }
})

test('the log never holds the key, the secret or the arguments', async () => {
  const { entries } = await outcomeOf(answeringPoll('yes'))
  const text = JSON.stringify(entries)
  for (const hidden of [SECRET, KEY, 'Release 4.2']) assert.ok(!text.includes(hidden))
})
