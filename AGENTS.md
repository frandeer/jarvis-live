# AION repository guidance

Preserve the existing visual identity and user audio permissions. Do not record or upload raw microphone or captured application audio. Do not read private ChatGPT databases or claim that this app has access to all ChatGPT tasks.

When actively working in this repository, publish concise factual progress to the local AION dashboard with the existing `npm run activity` command. Use one short keyword and one or two sentences describing the actual work. Publish at meaningful transitions, before a long command, and on completion or a genuine blocker. Do not invent progress, expose hidden reasoning, credentials or private unrelated content. Updates expire, so refresh the working update if the task is still active and the previous update has expired. Do not leave a completed task marked working.

Examples:

```sh
npm run activity -- working "코드 수정 중" "마이크 입력 처리를 수정하고 있습니다."
npm run activity -- review "테스트 중" "수정한 입력 경로와 화면 표시를 검증합니다."
npm run activity -- complete "수정 완료" "변경 사항을 적용하고 테스트를 통과했습니다."
```

This is an explicit local status feed, not an automatic connection to the ChatGPT conversation. Ordinary voice conversation does not populate it unless an authorized tool-enabled task publishes updates.

Run `npm test` for changes to signal processing, state transitions and input handling. For native changes, build with `npm run build:bridge`; confirm the architecture and test the output before claiming compatibility. Do not claim live capture works based only on synthetic tests. Keep generated account, activity and QA files out of Git.
