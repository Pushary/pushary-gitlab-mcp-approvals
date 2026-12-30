# Phone approvals for GitLab MCP

[GitLab MCP](https://github.com/zereight/gitlab-mcp) 3.6.0 can stop before a tool runs and ask a webhook for approval. This small receiver answers that webhook with a person: the question arrives through Pushary on the phone or in the Mac app, and the tool runs only after a yes. In a workspace with one person it can also arrive in Slack.

By default GitLab MCP uses `self-confirm`, where the agent confirms its own request. In `webhook` mode the answer comes from the webhook instead.

## Set it up

You need Node 20.3 or later, a Pushary API key from an Agent, Agent Pro or Team workspace ([start one](https://pushary.com/sign-up?from=agent&plan=agent&utm_source=github&utm_medium=oss-adapter&utm_campaign=pushary-gitlab-mcp-approvals&utm_content=readme)), and a secret that both sides share. Make one with `openssl rand -hex 32`.

Start the receiver on the same computer as GitLab MCP:

```bash
PUSHARY_API_KEY=pk_xxx.xxx GITLAB_APPROVAL_WEBHOOK_SECRET=paste-the-openssl-output npx -y @pushary/gitlab-mcp-approvals
```

Give GitLab MCP these settings:

```bash
GITLAB_TOOL_POLICY_APPROVE=create_issue,merge_merge_request
GITLAB_APPROVAL_MODE=webhook
GITLAB_APPROVAL_WEBHOOK_URL=http://127.0.0.1:8787/approve
GITLAB_APPROVAL_WEBHOOK_SECRET=paste-the-openssl-output
GITLAB_APPROVAL_TIMEOUT_MS=600000
```

Only the tools you list in `GITLAB_TOOL_POLICY_APPROVE` ask.

**Raise the tool time limit in your agent too.** Many MCP clients give up on a tool after 60 seconds, and then the answer comes too late.

## What counts as a yes

Only a yes from a person. A no, silence, a closed question, a stopped agent, a Pushary error or a stopped receiver all block the tool. When nobody answers, the receiver says no 4 seconds before GitLab MCP gives up and closes the question on your phone. It also closes the question when the agent stops waiting.

## Settings

| Name | Default | |
| --- | --- | --- |
| `PUSHARY_API_KEY` | none | Required |
| `GITLAB_APPROVAL_WEBHOOK_SECRET` | none | Required, at least 16 characters |
| `PORT` | `8787` | |
| `HOST` | `127.0.0.1` | GitLab MCP accepts plain http only on the same computer. Put https in front before you change this |
| `PUSHARY_BASE_URL` | `https://pushary.com` | |

## Send questions to the right person

On the Team plan, an approval routing rule can name the tool. The names are `gitlab-mcp.` and the GitLab MCP tool, such as `gitlab-mcp.merge_merge_request`.

## Limits

- GitLab MCP shortens the request before it asks: text to about 120 characters, lists to 10 items and objects to 50 fields. It hides secrets too. You see that something was left out, but you cannot read it.
- When the request is still longer than 4,000 characters, the receiver says no without asking.
- It is not made for Partner workspaces. Their questions go through another API.
- When Pushary is set to take answers in the terminal or the agent only, the receiver says no at once.
- GitLab MCP's audit log names the person, such as `Maria Lopez via Pushary`. It shows only `Pushary` when Pushary does not know the person, has no name for them, or could not read it in time. An answer through a shared link names nobody.
- GitLab MCP cannot check who answers its webhook. While the receiver is stopped, another program on the same computer could take its port and say yes. If your agent can run commands, run the receiver on another computer behind https.
- The question is sent once. If Pushary receives it but its reply is lost, the tool is blocked and the question stays on your phone for up to 10 minutes. A yes then does nothing.

## Help

[Report a problem](https://github.com/Pushary/pushary-gitlab-mcp-approvals/issues). GitLab MCP is a separate open source project and is not made by Pushary. MIT licence.
