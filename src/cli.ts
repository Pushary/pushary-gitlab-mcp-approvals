#!/usr/bin/env node
import { pusharyQuestions } from './pushary-questions.js'
import { APPROVAL_PATH, createReceiver } from './receiver.js'
import { readSettings } from './settings.js'

const reading = readSettings(process.env)

if (reading.kind === 'incomplete') {
  for (const problem of reading.problems) console.error(problem)
  process.exitCode = 1
} else {
  const { apiKey, baseUrl, secret, host, port } = reading.settings
  const server = createReceiver({
    secret,
    askPerson: pusharyQuestions({ apiKey, baseUrl }),
    log: entry => console.log(JSON.stringify({ at: new Date().toISOString(), ...entry })),
  })
  server.on('error', error => {
    console.error(`Could not start: ${error.message}`)
    process.exitCode = 1
  })
  const stop = (): void => {
    server.close()
    server.closeAllConnections()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  server.listen(port, host, () => console.log(`Waiting for GitLab MCP at http://${host}:${port}${APPROVAL_PATH}`))
}
