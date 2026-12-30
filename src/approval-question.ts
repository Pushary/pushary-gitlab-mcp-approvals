import type { ApprovalRequest } from './approval-request.js'
import { oneLine, truncated, withHiddenCharactersShown } from './visible-text.js'

export const AGENT_NAME = 'GitLab MCP'
export const TOOL_NAME_PREFIX = 'gitlab-mcp.'
export const ACTION_BODY_MAX = 4000
export const TOOL_NAME_MAX = 100
const TARGET_MAX = 80
const ARGUMENT_NAME_MAX = 100
export const QUESTION_ARGUMENTS_MAX = 1500
const ACTOR_MAX = 120
export const SHORTENED_NOTE = 'This list is shortened. Open Pushary to read the rest before you answer.'
const QUESTION_CONTEXT = 'An agent wants to change something in GitLab. GitLab MCP hides secrets and shortens long text, long lists and large objects before it asks. No answer means no.'

export interface ApprovalQuestion {
  readonly type: 'confirm'
  readonly wait: false
  readonly agentName: string
  readonly question: string
  readonly context: string
  readonly toolName: string
  readonly toolTarget?: string
  readonly actionBody: string
  readonly actor?: string
}

export type QuestionReading =
  | { readonly kind: 'reviewable'; readonly question: ApprovalQuestion }
  | { readonly kind: 'too_long' }

const targetsOf = (request: ApprovalRequest): readonly string[] => [
  ...(request.projectId ? [`project ${oneLine(request.projectId, TARGET_MAX - 'project '.length)}`] : []),
  ...(request.groupId ? [`group ${oneLine(request.groupId, TARGET_MAX - 'group '.length)}`] : []),
]

const argumentLinesOf = (request: ApprovalRequest): string => {
  const lines = Object.entries(request.maskedArguments)
    .map(([name, value]) => `${oneLine(name, ARGUMENT_NAME_MAX)}: ${withHiddenCharactersShown(JSON.stringify(value))}`)
    .join('\n')
  return lines.length <= QUESTION_ARGUMENTS_MAX ? lines : `${truncated(lines, QUESTION_ARGUMENTS_MAX)}\n${SHORTENED_NOTE}`
}

export const approvalQuestionOf = (request: ApprovalRequest): QuestionReading => {
  const tool = oneLine(request.toolName, TOOL_NAME_MAX - TOOL_NAME_PREFIX.length)
  const targets = targetsOf(request)
  const actionBody = withHiddenCharactersShown(JSON.stringify(request.maskedArguments, null, 2))
  if (actionBody.length > ACTION_BODY_MAX) return { kind: 'too_long' }
  const argumentLines = argumentLinesOf(request)
  return {
    kind: 'reviewable',
    question: {
      type: 'confirm',
      wait: false,
      agentName: AGENT_NAME,
      question: `Allow ${tool}${targets.length > 0 ? ` in ${targets.join(', ')}` : ''}?${argumentLines ? `\n\n${argumentLines}` : ''}`,
      context: QUESTION_CONTEXT,
      toolName: `${TOOL_NAME_PREFIX}${tool}`,
      ...(targets[0] ? { toolTarget: targets[0] } : {}),
      actionBody,
      ...(request.actor ? { actor: oneLine(request.actor, ACTOR_MAX) } : {}),
    },
  }
}
