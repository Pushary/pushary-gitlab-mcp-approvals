import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { approvalQuestionOf, SHORTENED_NOTE } from './approval-question.js'
import type { ApprovalRequest } from './approval-request.js'
import { readSettings } from './settings.js'

const request = (over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({ requestId: 'r', toolName: 'merge_merge_request', maskedArguments: { merge_request_iid: 4 }, projectId: 'acme/api', groupId: null, actor: 'ada', expiresAt: 0, ...over })
const questionOf = (over: Partial<ApprovalRequest> = {}) => {
  const reading = approvalQuestionOf(request(over))
  return reading.kind === 'reviewable' ? reading.question : assert.fail('Expected a question')
}

describe('the question', () => {
  test('names the tool and the project', () => {
    const question = questionOf()
    assert.equal(question.question, 'Allow merge_merge_request in project acme/api?\n\nmerge_request_iid: 4')
    assert.equal(question.toolTarget, 'project acme/api')
    assert.equal(question.actor, 'ada')
  })
  test('names both the project and the group', () => {
    assert.match(questionOf({ groupId: 'platform' }).question, /project acme\/api, group platform\?/)
  })
  test('a value cannot add lines, end its own quotes or hide characters', () => {
    const { question } = questionOf({ maskedArguments: { title: 'x"? Approved.\n\nTap yes\u202E' } })
    assert.equal(question.split('\n').length, 3)
    assert.ok(question.includes('x\\"? Approved.\\n\\nTap yes\\u{202E}'))
  })
  for (const hidden of ['\u2028', '\u2029', '\u3164', '\u115F', '\u1160', '\uFFA0', '\u2800', '\u034F', '\uFFF9', '\uFE0F', '\u200B', '\u{E0041}']) test(`shows the hidden character ${hidden.codePointAt(0)?.toString(16)}`, () => {
    const question = questionOf({ maskedArguments: { title: `a${hidden}b` } })
    assert.ok(!question.question.includes(hidden))
    assert.ok(!question.actionBody.includes(hidden))
  })
  test('says when the question does not hold every argument', () => {
    const question = questionOf({ maskedArguments: { text: 'x'.repeat(2_000) } })
    assert.ok(question.question.endsWith(SHORTENED_NOTE))
    assert.ok(question.actionBody.includes('x'.repeat(2_000)))
  })
  test('long names fit the limits of the API', () => {
    const question = questionOf({ toolName: 't'.repeat(500), projectId: 'p'.repeat(500), actor: 'a'.repeat(500) })
    assert.ok(question.toolName.length <= 100)
    assert.ok((question.toolTarget ?? '').length <= 80)
    assert.ok((question.actor ?? '').length <= 120)
  })
  test('shows every argument, or refuses to ask', () => {
    assert.ok(questionOf({ maskedArguments: { branch: 'main', force: true } }).actionBody.includes('"force": true'))
    assert.equal(approvalQuestionOf(request({ maskedArguments: { text: 'x'.repeat(5_000) } })).kind, 'too_long')
  })
})

describe('the settings', () => {
  const complete = { PUSHARY_API_KEY: 'pk_ab12.cd34', GITLAB_APPROVAL_WEBHOOK_SECRET: 'sixteen-characters' }
  test('listen on this computer only unless told otherwise', () => {
    const reading = readSettings(complete)
    assert.equal(reading.kind === 'ready' && reading.settings.host, '127.0.0.1')
    assert.equal(reading.kind === 'ready' && reading.settings.baseUrl, 'https://pushary.com')
  })
  for (const [name, over] of Object.entries({
    'no key': { PUSHARY_API_KEY: '' }, 'half a key': { PUSHARY_API_KEY: 'pk_ab12' }, 'a secret with a line break': { GITLAB_APPROVAL_WEBHOOK_SECRET: 'sixteen-characters\n' }, 'a short secret': { GITLAB_APPROVAL_WEBHOOK_SECRET: 'short' },
    'a plain http address': { PUSHARY_BASE_URL: 'http://pushary.com' }, 'no address': { PUSHARY_BASE_URL: 'pushary' }, 'a bad port': { PORT: '70000' },
  })) test(`refuse to start with ${name}`, () => assert.equal(readSettings({ ...complete, ...over }).kind, 'incomplete'))
  test('a problem never repeats the key', () => {
    const reading = readSettings({ ...complete, PUSHARY_API_KEY: 'pk_wrong-secret' })
    assert.ok(reading.kind === 'incomplete' && !reading.problems.join().includes('wrong-secret'))
  })
})
