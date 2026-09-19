---
name: jarvis
description: Publish concise factual work status and verification summaries to the user's local JARVIS dashboard during an authorized task. Use when the user invokes Jarvis or asks to show the agent's current work in that dashboard. Does not provide wake-word recognition or access private ChatGPT conversations.
---

# Jarvis

Complete the user's actual task with appropriate tools. Keep JARVIS informed through explicit local reports, never inferred or invented progress.

## Connect

Run the helper by its absolute path:

```sh
node <skill-directory>/scripts/report.mjs working "코드 수정 중" "입력 처리의 오류를 수정하고 있습니다."
```

The helper resolves `JARVIS_PROJECT`, the local `project.json` written by the installer, or the repository containing this skill. If it cannot resolve the project, ask for its location instead of searching unrelated files. On another Mac, run `npm run install:skill` in the cloned repository. It installs the skill and records that Mac's project location locally; no machine-specific path is uploaded.

## Factual Updates

- Publish a short keyword and one or two sentences at task start, meaningful transitions, before a long operation, and completion or a genuine blocker.
- States: `working`, `review`, `waiting`, `complete`, `error`.
- Working updates expire after 90 seconds. Publish a fresh truthful update if still actively working after expiry. Do not leave completed work marked working.
- Summarize what changed, what passed or failed, or which exact public account/artifact needs confirmation. Distinguish observed, user-reported and unverified results.
- For a confirmation, publish `waiting` with the candidate and reason, then get the user's decision before the consequential action.
- Never include credentials, hidden reasoning, raw audio or private unrelated content. The feed is visible and keeps recent local history.
- Do not infer task actions from sound. Ordinary ChatGPT voice output does not automatically provide task metadata.
- If display delivery fails, continue permitted work when possible and report the limitation. Do not change accounts, permissions or recording settings just to display status.

This skill only reports work. It does not authorize extra tasks, grant microphone access, implement a wake word or intercept all ChatGPT conversations.
