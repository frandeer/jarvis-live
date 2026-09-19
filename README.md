# JARVIS Live

Previously called AION. Internal audio-bridge identifiers retain that name so existing macOS capture permissions are not needlessly reset.

[한국어 시작 안내](QUICKSTART.ko.md)

Live audio-reactive circular HUD inspired by the supplied reference: cyan segmented rings, a silver point-cloud sphere, radial frequency bars and a gold amplitude gauge. It can react to microphone input or the output audio of an explicitly selected Mac app. This remains a companion browser view, not an embedded Codex sprite pet. Existing AION and Loop pets are unchanged.

## Run

```sh
npm ci
npm run build:bridge
npm start
```

Open the localhost URL printed by the server. It binds only to `127.0.0.1`, starting at port 4317 and selecting the next available port if occupied.

Click the lower microphone icon to enable local input, then grant browser permission. Click it again to stop. Its dedicated lower bar shows AION's microphone input, not proof of ChatGPT transcription. Demo mode generates a labeled synthetic signal and never uses the microphone. Gain, smoothing, device selection, ambient rotation, demo and mini-window controls are inside Settings. App connection, fullscreen and Settings remain as compact upper-right controls. Reduced-motion preferences disable ambient rotation and typing effects by default.

Microphone input is analyzed in memory using Web Audio. There is no recording, upload, speech recognition, assistant response, analytics or remote asset request. Input is not connected to speakers. Switching to demo, cancelling permission, closing the page or stopping input releases audio tracks.

## Connect Existing ChatGPT / Codex Voice Audio

Requires macOS 14 or later. The included native helper was compiled for this Mac; rebuilding requires Xcode command-line tools. No API key or new AI voice session is used.

1. Open JARVIS and click `시작` to request microphone, fullscreen and app audio together, or use the separate app connection control in Settings.
2. In the macOS system picker, explicitly choose the app that is playing the voice conversation, such as Codex or ChatGPT. The picker only permits a single application, not the entire display. Follow any macOS capture-permission prompts yourself.
3. Continue using the existing voice controls in that app. AION receives the selected app's output level and frequency bands. Its microphone stays off unless you separately enable the microphone button. The microphone and app-output paths can now run simultaneously; switching either off leaves the other running.
4. Click `종료` to stop both inputs, disconnect app audio in Settings, switch to demo, or use the audio bridge's menu-bar stop action. Switching only the microphone does not stop app audio.

ScreenCaptureKit uses a screen/audio selection UI, but this helper registers only an audio output. No video buffers are delivered to it. Raw PCM exists transiently in the helper's memory for Accelerate-based frequency analysis, then is discarded. Only RMS and 96 normalized frequency bands are sent to the Node parent over a private process pipe and delivered to the browser over localhost SSE. Nothing is recorded or uploaded. The page reports app audio, not inferred AI thinking or speaking states: other sounds from the same selected app can also move the gauge.

The helper never starts automatically at page load. Explicit app selection is required, selection times out after two minutes, and stale audio levels decay to silence. A same-tab refresh can reattach the exact already-authorized capture using short-lived session metadata; it cannot create a new capture. After the last dashboard or mini-window client disappears, capture stops following a ten-second reconnect grace period. Explicit Disconnect stops immediately. Browser microphone input still requires the microphone button after a page reload. Control requests require same-origin headers and a live UI event connection. The server binds only to loopback and does not serve the native executable over HTTP.

## Dashboard and Mini Window

The dashboard shows a local date and a twelve-hour clock with seconds. Current work summaries are pinned above a scrollable history; new entries auto-follow after the typing layout settles. Icons come from explicit work status and audio-input state, not inferred internal AI reasoning.

The local service queries the logged-in Codex CLI's read-only account limits every minute while the dashboard is being viewed. It stores only normalized percentages, window durations and reset times, never account identifiers or tokens. The bar shows the last successful query time and reports refresh failures or stale snapshots. The live countdown uses the account-provided reset timestamp and never invents a full allowance after reset. A working, signed-in Codex CLI is needed; set `CODEX_BIN` before launching if automatic executable selection finds the wrong installation.

After connecting app audio, open Settings and choose `미니 창`. A local floating Mac window shows only the gauge, can be dragged, and stays above ordinary app windows. Hover over its corner to close it; the menu-bar item also provides size controls. Mini reuses the existing app-audio capture without starting another one. While it remains open, it keeps that capture alive even if the main dashboard closes. The mini window currently mirrors app output only; browser microphone input is local to the dashboard.

The local mini build uses a guarded private WebKit background-drawing toggle because macOS WKWebView's public under-page color does not by itself guarantee transparent content. This is a local experimental app, not an App Store-ready distribution. The native window and gauge have been opened visually; its live audio sync still needs checking after app selection.

The center distinguishes microphone activity, app-output activity, both inputs and standby. These are signal observations, not speech transcription or speaker identification; loudspeaker audio may also be picked up by the microphone.

The right panel contains compact, chronological AION work summaries and a separate collapsed connection log. These summaries come ONLY from explicit local task updates, not the private ChatGPT conversation or guessed audio meaning. The automatic ChatGPT task connection remains marked unlinked. This bridge does not access ChatGPT messages, internal reasoning, tools or account data.

## Explicit Task Updates

While doing work on this project, publish an actual current action using:

```sh
npm run activity -- working "코드 수정 중" "마이크와 앱 출력이 함께 반응하도록 입력 처리를 변경합니다."
npm run activity -- review "화면 검증 중" "중앙 문구와 오른쪽 요약의 표시를 확인합니다."
npm run activity -- complete "수정 완료" "변경 사항과 검증 결과를 짧게 정리합니다."
```

Allowed states: working, review, waiting, complete, error. Only concise facts should be published. The center drops stale working updates after 90 seconds and completion updates after 20 seconds; the latest 20 summaries remain as timestamped history. AION polls the local feed once per second. A task state is not inferred from silence. Other ChatGPT tasks do not automatically publish to this feed.

## Why This Does Not Drift

The scene has one fixed origin, a fixed orthographic camera and deterministic geometry. Input changes radial bar length, the gold arc, brightness and small internal particle displacement. No independently generated frames are swapped, and the camera and assembly center do not move. Three.js renders the scene directly rather than replaying generated sprite images.

## Verification

`npm test` covers RMS measurement, time-based bounded envelope smoothing and frequency-band mapping. Browser verification used Playwright with a synthetic WAV fed through Chromium's actual `getUserMedia` path, never the user's microphone. Tests covered:

- Nonblank canvas and visible signal-driven pixel changes.
- Fixed scene center and live input/silence response.
- Stop releasing tracks, demo without microphone and permission-prompt cancellation.
- Permission denial with an actionable message.
- Gain/smoothing controls, reduced motion and mobile widths 390/320.
- No page errors, horizontal overflow or external network requests.

Local QA reports and captured screenshots are generated under `qa/` and deliberately excluded from Git. Real physical microphone permission, device gain and acoustics still depend on the user's browser and hardware.

Native extension verification: ad-hoc signed local builds and synthetic 1 kHz/silence spectrum self-test; Node protocol/security tests; browser simulation of the bridge transport, stale-frame decay, disconnect, panel state and widths 1440/950/390/320. See `qa/app-audio-verification.json`. The user subsequently confirmed actual ChatGPT output drove the main gauge. Later reconnect changes pass unit tests but require a fresh real-session refresh check; the first in-app-browser attempt exposed a navigation classification issue that was corrected. Do not interpret simulated tests as verification of every live hardware path.

## References

- [Web Audio AnalyserNode](https://developer.mozilla.org/en-US/docs/Web/API/AnalyserNode)
- [getUserMedia permissions and secure contexts](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html)
- [Apple's system content-sharing picker](https://developer.apple.com/documentation/screencapturekit/sccontentsharingpicker)
- [Application-scoped ScreenCaptureKit filters](https://developer.apple.com/documentation/screencapturekit/sccontentfilter/init(display:including:exceptingwindows:))

The supplied screenshot informed the geometry and palette; it is not copied into the runtime. No image-generation model was used for this live implementation.
