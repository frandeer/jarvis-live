# JARVIS Live

JARVIS Live is a local, audio-reactive dashboard. A circular Three.js visualizer responds to a microphone or to the output of one app you select on macOS. An optional task feed displays updates explicitly sent by an agent or a local script.

![JARVIS Live dashboard with its animated circular visualizer and task panel](docs/demo.gif)

[한국어 시작 안내](QUICKSTART.ko.md)

The app was previously called AION. Some native identifiers and filenames retain that name to preserve existing macOS capture permissions.

## Try the demo

The synthetic demo needs Node.js 20 or later, npm, and a browser with WebGL. It doesn't need a microphone, a Codex login, or the macOS audio bridge. Starting the server also attempts a local Codex CLI account-limit query; see [Codex usage](#codex-usage) for what this does and stores.

Clone the repository or extract its ZIP, then run these commands from the project directory:

```sh
npm ci
npm start
```

Open the localhost URL printed in the terminal. Select **설정** (Settings), then **데모** (Demo). The rings and gauge respond to a generated signal; no audio input is used. Select **데모** again to stop it. Press Ctrl+C in the terminal to stop the server.

The server listens on `127.0.0.1`, starting at port 4317 and trying the next port through 4340 if needed.

## Use live audio

For microphone input, select the microphone icon at the bottom of the dashboard and grant the browser permission. Select it again to stop. Settings contains input-device, sensitivity, smoothing and display controls.

To visualize an app's output, you need macOS 14 or later and Xcode Command Line Tools or Xcode. Stop the server, build the native bridge and mini window for the architecture of the Node process, then restart:

```sh
npm run build:bridge
npm start
```

1. Open **설정** and select **앱 연결** (Connect app).
2. Choose the app playing audio in the macOS system picker and respond to any capture-permission prompt.
3. To stop app audio, select **연결 끊기** in Settings or use the audio bridge's menu-bar stop action.

Microphone and app audio can run independently or together. The top **시작** button requests microphone access and fullscreen, then opens the app picker once the microphone starts. **종료** stops both inputs when both are active. Switching to Demo also stops both. Audio from other sources within the selected app can move the visualizer; it does not identify a speaker or transcribe speech.

The included `Start AION.command` launcher runs `npm ci` if the Three.js dependency is missing and builds the native programs if either executable is missing, then opens the browser. The source build uses an ad-hoc signature; it is not a notarized installer. Native build targets are `arm64` and `x86_64`; a successful build or synthetic test alone does not establish live capture compatibility on a particular Mac.

## Audio and privacy

Microphone samples are analyzed in the browser's memory and are not routed to speakers. The macOS bridge receives the selected app's audio in memory and sends RMS level and 96 frequency bands to the local Node process, which delivers them to the browser over localhost. Raw microphone and app audio are not recorded or uploaded. ScreenCaptureKit uses a system sharing picker, but the bridge registers only an audio output and receives no video buffers.

The bridge starts only after an explicit app selection request. A selection times out after two minutes. A same-tab refresh can reattach an existing authorized capture during a short reconnect window; it cannot start a new one. When the last dashboard or mini-window connection closes, capture stops after a ten-second reconnect grace period. Explicit disconnection stops it immediately. Browser microphone access must be enabled again after a reload.

## Task feed and mini window

The task panel shows explicit local updates, not information inferred from audio. For example, while checking the feed:

```sh
npm run activity -- working "화면 확인 중" "작업 알림 표시를 확인합니다."
npm run activity -- complete "확인 완료" "작업 알림 표시 확인을 마쳤습니다."
```

The supported states are `working`, `review`, `waiting`, `complete` and `error`. The current working update expires after 90 seconds and a completion update after 20 seconds; the feed retains the latest 20 summaries locally. Updates should describe actual work. Normal ChatGPT conversations do not populate this feed automatically, and the app does not read private ChatGPT databases.

To install the optional Codex skill for sending updates, run `npm run install:skill`, refresh the app's skills and invoke `$jarvis` for a task. The installer registers the local project path on that Mac.

After connecting app audio, select **미니 창** (Mini window) in Settings to open a floating gauge. It reuses the same app capture, which stays active while the mini window remains connected. The mini window displays app output only; browser microphone input stays in the dashboard. Its transparency uses a guarded private WebKit toggle and is experimental.

## Codex usage

The server attempts a Codex CLI account-limit query at startup and about once a minute while the dashboard is being viewed. It also continues to attempt refreshes for up to two minutes after startup or the latest dashboard usage request. A signed-in CLI is required for results. If it is unavailable or the query fails, the panel reports the failure or the last available snapshot. Set `CODEX_BIN` before launch if a different executable should be used.

The local `account/` folder stores normalized usage percentages, window durations, reset times and query metadata. The app doesn't store account identifiers or tokens in this snapshot. This account query is separate from audio processing and may involve network access through the Codex CLI.

## Development

```sh
npm test
```

The Node tests cover signal processing, rendering behavior, task updates, account snapshots and bridge protocol handling. The native bridge also has a synthetic self-test after building:

```sh
"native-build/AION Audio Bridge.app/Contents/MacOS/AIONAudioBridge" --self-test
```

Live microphone permission, macOS app selection, capture and mini-window behavior depend on the actual browser, hardware and OS permissions. Test those paths on the target machine.
