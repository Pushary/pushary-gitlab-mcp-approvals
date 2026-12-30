import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface StubReply { readonly status: number; readonly body: unknown }
export interface StubCall { readonly method: string; readonly path: string; readonly authorization: string | undefined; readonly body: unknown }
export type StubAnswer = (call: StubCall, earlier: readonly StubCall[]) => StubReply | Promise<StubReply>

export const QUESTION_ID = '5b0c1a52-9a43-4a3a-8a51-0d9b3f1f7c11'
export const pending: StubReply = { status: 200, body: { correlationId: QUESTION_ID, status: 'pending', answered: false } }
export const answered = (value: string, answeredBy?: unknown): StubReply => ({ status: 200, body: { correlationId: QUESTION_ID, status: 'answered', answered: true, value, ...(answeredBy === undefined ? {} : { answeredBy }) } })

export const startPusharyStub = async (answer: StubAnswer) => {
  const calls: StubCall[] = []
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += String(chunk)
    const call: StubCall = { method: request.method ?? '', path: request.url ?? '', authorization: request.headers.authorization, body: text ? JSON.parse(text) : null }
    const earlier = [...calls]
    calls.push(call)
    const reply = await answer(call, earlier)
    response.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    calls,
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => { server.closeAllConnections(); server.close() },
  }
}
