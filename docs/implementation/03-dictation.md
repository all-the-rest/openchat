# 03 — Dictation (V2, FR-34 … FR-36)

**Status:** 2026-11-17. Web side of dictation: the microphone control, the
browser capture, the transcription request and the caret insertion. The BFF
route and the contract types are described by their fixed wire surface; the
behavior specification stays in `docs/spec/04-composer.md`.

## Flow

```
MediaRecorder (device-local capture)
  │  Blob with the first supported type:
  │  audio/webm;codecs=opus → audio/mp4 → audio/ogg
  ▼
POST /api/transcribe?language=<locale>        same origin, cookies included
  │  raw audio body, content-type = base MIME (audio/webm, audio/mp4, audio/ogg)
  ▼
BFF :8787 ──▶ Whisper-compatible STT (STT_URL)
  │  200 { text, durationMs }
  ▼
Composer: insert at the caret in the draft
```

The transcript is never sent: it becomes editable text in the composer, and the
owner can correct it before pressing Enter. No audio is written to disk by the
web app, none is kept after transcription, and no object URL is created for
playback.

## Components

| File | Responsibility |
| --- | --- |
| `apps/web/src/dictation/useDictation.ts` | state machine, permission, limits, request, retry |
| `apps/web/src/dictation/recorder.ts` | `MediaRecorder`/`AudioContext` objects, RMS level, teardown, blob assembly |
| `apps/web/src/dictation/format.ts` | MIME preference, base MIME, `m:ss`, byte formatting |
| `apps/web/src/dictation/errors.ts` | capture and BFF failures → one error code each |
| `apps/web/src/dictation/useDictationConfig.ts` | reads `dictation` from `GET /api/info` once per page |
| `apps/web/src/dictation/DictationButton.tsx` | pointer/keyboard gestures, busy state, accessible name |
| `apps/web/src/dictation/RecordingPill.tsx` | elapsed clock, RMS meter, stop and cancel |
| `apps/web/src/dictation/DictationFeedback.tsx` | busy line, limit note, error alert, retry |
| `apps/web/src/chat/Composer.tsx` | wires the hook, caret insertion, focus |

`Composer` accepts an explicit `dictation` prop for tests; in the app it is
omitted and the capability is read from `/api/info`. A missing or failed answer
means "off": no button, and no microphone request.

## State machine

| State | Entered by | Visible | Leaves by |
| --- | --- | --- | --- |
| `idle` | mount, cancel, successful insert | mic button | pointer press / Enter / Space → `requesting` |
| `requesting` | `begin()` inside the gesture | pill "Requesting microphone…", cancel | permission granted → `recording`; denied/failed → `error`; Escape or cancel → `idle` |
| `recording` | `recorder.start(500)` | pill with `m:ss`, level meter, stop, cancel | stop, byte limit or time limit → `transcribing`; Escape or cancel → `idle`; unmount → teardown |
| `transcribing` | recorder stopped, or retry | spinner on the button, "Transcribing…" | 200 with text → `idle` + insert; any failure → `error` |
| `error` | capture or transcription failure | alert with message, Retry, dismiss | Retry → `transcribing` (same blob) or `requesting` (new capture); mic press → `requesting` |

```
idle ──press/key──▶ requesting ──granted──▶ recording ──stop/limit──▶ transcribing
  ▲                     │                      │                          │
  │                  denied                    Escape/cancel          success + insert
  │                     ▼                      ▼                          │
  └──── dismiss ◀──── error ◀──── failure ◀──── idle ◀─────────────────────┘
```

`getUserMedia` is called from the pointer-down/key-down handler, never from an
effect. That satisfies iOS Safari's gesture requirement and the spec rule that
no permission prompt appears on page load.

## Gestures and keyboard

- **Press and hold**: pointer down starts capture; once capture has started,
  releasing after at least 350 ms stops and transcribes. A release while the
  permission prompt is still open cancels the gesture: the granted stream is
  stopped, nothing is stored, and the next press starts over.
- **Click to toggle**: a shorter first press keeps recording hands-free; the
  next click stops. The click event that belongs to the starting press is
  ignored, so one click never starts and stops at once.
- **Enter / Space** on the focused button toggles recording. `keydown` calls
  `preventDefault`, so the native click cannot toggle twice.
- **Escape** cancels while `requesting` or `recording`. The listener sits on
  `window` in the capture phase and stops propagation, so recording wins over a
  menu that also reacts to Escape.
- **Unmount** (route change) tears the recorder down, stops all tracks, closes
  the `AudioContext` and discards the chunks; the microphone is never left open.

## Configuration

| Knob | Source | Default | Use |
| --- | --- | --- | --- |
| `dictation.enabled` | `GET /api/info` | absent → off | renders the button only when true |
| `dictation.maxSeconds` | `GET /api/info` | 120 | checked every 100 ms; reaching it stops capture and transcribes the existing audio |
| `dictation.maxBytes` | `GET /api/info` | 25 MiB | `dataavailable` chunks accumulate (500 ms timeslice); a chunk that would cross the cap is dropped, so the blob never exceeds it |
| `?language` | current UI locale (`en`, `de`) | — | optional hint for the STT service |

The time and byte limits both keep what was recorded: the note
(`dictation.limit.time` / `dictation.limit.size`) stays visible while the
transcript arrives and is cleared by the next recording.

## Errors

| UI code | Trigger | Message key |
| --- | --- | --- |
| `permission` | `getUserMedia` rejects with `NotAllowedError`, `PermissionDeniedError`, `SecurityError` | `dictation.error.permission` |
| `no_device` | `NotFoundError`, `DevicesNotFoundError`, `OverconstrainedError` | `dictation.error.noDevice` |
| `unsupported` | no candidate passes `MediaRecorder.isTypeSupported`, recorder construction fails, or `mediaDevices` is missing; BFF `415 unsupported_media_type` | `dictation.error.unsupported` |
| `too_large` | BFF `413 payload_too_large` | `dictation.error.tooLarge` |
| `unavailable` | BFF `503 stt_unavailable` | `dictation.error.unavailable` |
| `timeout` | BFF `504 stt_timeout` | `dictation.error.timeout` |
| `empty_transcript` | BFF `422 empty_transcript`, or a blank `text` in a 200 | `dictation.error.empty` |
| `failed` | BFF `502 stt_failed`, recorder failure, or an unmapped status | `dictation.error.failed` |
| `network` | `fetch` rejected before a response (`TypeError`) | `dictation.error.network` |

Every error is a `role="alert"` line below the composer. **Retry** re-sends the
same blob for a transcription failure; for a capture failure, or after an empty
transcript (the client-side blank branch or a BFF `422`), it starts a new
recording, because the same bytes cannot produce words on a second attempt. The
draft is never touched by an error, and `Dismiss` clears the alert without
changing the draft.

## Tests

| File | Cases |
| --- | --- |
| `apps/web/test/dictation.test.tsx` | hides the microphone when disabled; never requests the microphone on mount; reads `/api/info` when no override is given; denied permission sends no request; no supported format fails loudly before `getUserMedia`; cancel sends no request and keeps the draft; stop sends the recorded MIME, shows "Transcribing…", inserts at the caret and keeps focus; empty transcript keeps the draft; 503 keeps the recording and retries the same blob; 504 is recoverable; the blob never crosses the byte limit; the time limit auto-stops with a note; releasing a held microphone stops the capture; a short press stays hands-free until the next click; a `422` retry starts a new recording |
| `apps/web/test/dictation-keyboard.test.tsx` | Escape cancels and sends nothing; Enter toggles on and off; Space toggles on and off |
| `apps/web/test/dictation-format.test.ts` | MIME preference order and no-format case; codec parameter dropped from the request; `m:ss`; byte formatting |
| `apps/web/test/dictation-harness.tsx` | doubles for `navigator.mediaDevices.getUserMedia`, `MediaRecorder`, `AudioContext`/`AnalyserNode`, `fetch`, `URL.createObjectURL`; shared composer render and start helper |
| `apps/web/test/composer.test.tsx` | unchanged: send, Shift+Enter, failed send keeps the draft, stop button |

The caret case uses the draft `Dear , please review.` with the caret at index 5
and the transcript `Ada`; the result is `Dear Ada, please review.` with the
caret at 8 and focus back in the textarea. Keyboard cases focus the button and
assert the pill appears on the first key and the request happens on the second.

## Verification

```text
pnpm --filter @openchat/web run test   # 15 files, 91 tests
pnpm run lint                          # i18n gate + all workspace typechecks
pnpm run typecheck                     # all workspace typechecks
pnpm run build                         # web, server, packages
wc -l apps/web/src/chat/* apps/web/src/dictation/*
node scripts/count-long-files.ts       # 0
node scripts/count-tests.ts            # 203
```

All new files stay below 400 lines. This slice adds 40 declarations in total
(163 → 203), including the BFF, web and one E2E spec; the ratchet baseline
moves 163 → 203 in the same commit.

## Not covered

- **Live partial text.** The spec marks it optional; there is no streaming STT
  path, so the UI shows "Transcribing…" and inserts once.
- **Audio review before sending.** Cancel discards; there is no playback or
  waveform of the finished recording.
- **Aborting an in-flight transcription.** Dismiss and unmount ignore a late
  result; the HTTP request is not cancelled.
- **Browser matrix.** MIME selection and the gesture path are unit-tested with
  doubles; Safari/iOS and a real microphone are manual checks.
- **Hold released during the permission prompt.** The stream that arrives
  afterwards is stopped and the control returns to idle without an error; a
  second press is needed. `pointerup` while the browser's permission bubble is
  open is not automated (the E2E auto-accepts).
- **Server and STT behavior.** Timeouts, the Whisper call and the file-size cap
  are the BFF's tests, not this suite. The web side only maps the documented
  status codes.
- **Screenshots.** The recording pill is captured at 390 and 1440 px (see
  [`02-ui-review.md`](02-ui-review.md)); the permission-request state, the error
  line and the limit notice are covered by jsdom, not by pixels.

## E2E

`apps/web/e2e/dictation.spec.ts` runs one Chromium test against real browser
capture, with no page-level doubles:

- `apps/web/e2e/fake-stt.ts` is a Whisper-compatible stub on `127.0.0.1:8899`:
  `GET /healthz` answers `{"ok":true}` and `POST /audio/transcriptions` reads
  and discards the multipart body, then answers
  `{"text":"Diktat aus dem Browser."}`. Every other path is 404; bodies are
  never logged. Playwright starts it as a third `webServer` (its own port, no
  reuse), and the BFF runs with `STT_URL=http://127.0.0.1:8899`, so `/api/info`
  advertises dictation. It runs as `node e2e/fake-stt.ts`: `tsx` is not a
  dependency of `@openchat/web`, and Node ≥ 24 strips the types of this
  erasable-syntax file itself.
- Chromium launches with `--use-fake-device-for-media-stream` and
  `--use-fake-ui-for-media-stream`; the browser context also grants
  `microphone`. The real `MediaRecorder` therefore records `audio/webm` chunks
  from the fake device without an OS microphone or a permission prompt.

The test proves:

- the mic button appears only because `/api/info` reports `dictation.enabled`;
- a press starts real capture, the recording pill shows, and its `m:ss` clock
  advances;
- stopping sends exactly one `POST /api/transcribe`; the fake transcript is
  inserted at the caret in the draft, the busy line clears, and the transcript
  still holds no `message-user`/`message-assistant` — dictation inserts, it
  never sends;
- Escape during a second recording cancels it: no further `/api/transcribe`
  request and the draft is unchanged;
- the external-request guard stays empty.

It deliberately does not cover: a physical microphone or the permission
prompt, real Whisper output, quality or latency, the BFF's timeout and size
caps (server tests), Safari/iOS `audio/mp4`, or the pill's pixels (not in the
UI-review manifest).


## Screenshots

`apps/web/playwright.screenshots.config.ts` boots the same fake STT service and
passes `STT_URL` to the BFF, so the UI-review capture set shows the real
configured state. The `chat-empty` route carries a `start-dictation` variant
(`{ name: "recording" }`): the harness clicks the mic, waits for the pill and
lets the clock reach `0:01` before capturing. Result: two new PNGs,
`ui-review/empty/{desktop,mobile}/chat-empty-recording-sec0.png`, and the mic
now appears in every authenticated capture. See
[`02-ui-review.md`](02-ui-review.md) for the reviewed states and the findings.

## Production sidecar: whisper.cpp in the Hans compose (issue #88)

The BFF contract above (`POST /api/transcribe` → `{STT_URL}/audio/transcriptions`,
`model=whisper-1`, 30 s deadline, `.text` parsing, error map) is unchanged. This
section records the production sidecar that satisfies it on the Hans stack:
`deploy/Dockerfile.stt` + the `stt` service in `compose.hans.yaml`.

### Runtime decision

- **whisper.cpp `whisper-server`** (single CPU binary, no Python runtime) —
  the locked choice. Upstream's tree carries only unpinned dev images
  (`.devops/main.Dockerfile`: `ubuntu:22.04`, builds `base.en` via make — no
  server/model pin; verified at the pinned commit, 2026-12-16), so
  `deploy/Dockerfile.stt` builds the pinned
  source tarball multi-stage and bakes in the model (below). Build on the
  deployment host: the ggml CPU backend compiles for that host.
- **faster-whisper (int8) fallback trigger:** only if, on the target host,
  the pinned whisper.cpp build fails outright or German output is unusable
  after the model fallback below. It is a different runtime (Python +
  ctranslate2 models) and a new image; swapping it in requires re-verifying
  the table below against its server, as its own issue — never a silent
  `STT_URL` repoint.
- **Model fallback trigger (measured, not hypothetical):** after the owner
  smoke below, if wall time exceeds the clip duration on the deployment host,
  switch the three `STT_MODEL_*` ARG defaults in `deploy/Dockerfile.stt`
  together to the base-q8_0 pin in the sizing table, rebuild `stt`, re-smoke.
  The flip updates doc03's pin/sizing tables in the same change:
  `hans-compose.test.ts` pins Dockerfile↔doc03 equality (model sha, source
  commit, tarball sha, base digest, model URL/file) and fails until both
  sides match — update the gates together, never by loosening them.
  On the 4-CPU dind host used for the 2026-12-16 smoke this trigger fired for
  small-q5_1 (see sizing) and did not fire for base-q8_0; dind's per-core
  speed is not the VPS's, so the VPS decides by its own measurement.

### Pinned inputs (single source: `deploy/Dockerfile.stt` ARGs)

| Input | Value |
| --- | --- |
| whisper.cpp | v1.9.6 tarball of commit `96ec4d9823e9d0211944172da35f9f29134af990` |
| Source tarball sha256 | `4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7` (10070481 B, fetched 2026-12-16; verified in-build — if GitHub ever regenerates the archive bytes the build fails loudly at the pin and the owner re-pins deliberately) |
| Model (default) | `ggml-small-q5_1.bin` (multilingual, incl. German), 190085487 bytes |
| Model source | `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin` |
| Model sha256 | `ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb` |
| Base image | `debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e` (both stages) |

The sha256 was computed 2026-12-16 over the file downloaded from the source
URL above (size matches the registry's `x-linked-size` 190085487), and the
same digest was re-verified inside the built image (`sha256sum` of
`/models/model.bin`). The build downloads the model and runs `sha256sum -c`
before compiling: a corrupted, substituted or unreachable model fails the
build loudly; there is no runtime download and no silent fallback model. A
model upgrade is a deliberate three-ARG edit (file + URL + sha256), reviewed
like the Hans image pin.

### Endpoint-shape verification (BFF ↔ whisper-server v1.9.6)

Traced from the pinned `examples/server/server.cpp` (`get_req_parameters`,
the inference handler, `--convert` branch) and confirmed live in the smoke
below. No mismatch required a BFF change.

| BFF sends / expects (`apps/server/src/transcribe.ts`) | whisper-server v1.9.6 | Verdict |
| --- | --- | --- |
| `POST {STT_URL}/audio/transcriptions` | `--inference-path /v1/audio/transcriptions` listens there; with `STT_URL=http://stt:8090/v1` the BFF's appended path lands exactly on it | match (compose sets both halves) |
| multipart `file`, filename `audio.<subtype>`, part content-type = base MIME | reads field `file`; with `--convert` decodes webm/mp4/ogg via its `ffmpeg` binary to WAV (without `--convert` it reads WAV only and browser clips would 400) | match; `--convert` + ffmpeg in the image are required, not optional |
| `model=whisper-1` | inference handler has no `model` case in `get_req_parameters` — the field is ignored. (`model` is read only by `POST /load`, as a filesystem path.) | accepted-and-ignored; the model is the image's `--model` file. No BFF change |
| `language=<hint>` (validated 2–3 letters, optional `-xx`; UI sends `en`/`de`) | expects a whisper language code (`de`, `en`, …) or `auto`; server default is `-l auto` for hint-less requests | match for the UI's `en`/`de`. Residual: a hint like `en-US` yields `whisper_lang_id = -1` upstream (degraded prompt token, no crash) — the shipped UI never sends one (locales are `en`/`de`); fixing that would be a BFF change, out of this issue's scope |
| no `response_format` | default `json` → `{"text": "…"}` (the generic JSON branch) | match — exactly what `transcriptText()` parses |
| optional `Authorization: Bearer <STT_API_KEY>` | no authentication is performed; headers are ignored | leave `STT_API_KEY` empty for the in-stack sidecar (env templates say so too); the internal `sttnet` network — members `bff` + `stt` only — is the trust boundary (see residuals) |
| 30 s `AbortController` deadline; upstream non-2xx → `502 stt_failed`, abort → `504 stt_timeout`, invalid/empty JSON text → `502`/`422` | upstream 400 (no/bad file) / 500 (decode or inference failure) surface as BFF 502; a stalled inference is cut by the BFF deadline (504). Server read/write timeouts default to 600 s upstream and never govern the UX | match; failure behaviour unchanged, including UI retry of the same blob |
| raw audio capped by `DICTATION_MAX_BYTES` (default 25 MiB) before forwarding | no own size cap needed: the BFF cap bounds the upload; a 120 s mono clip converts to ≈4 MiB WAV in the 128 MiB `/tmp` tmpfs | match |

Sidecar flags in compose: `--host 0.0.0.0 --port 8090 --model /models/model.bin
--inference-path /v1/audio/transcriptions --convert --tmp-dir /tmp -ng -l auto
-t ${STT_THREADS:-3}`. `-ng` pins CPU-only (the image builds no GPU backend).

### Sizing

Deployment-host facts on record (`14-deployment.md`, `38-hans-deployment.md`):
`MemTotal` 7648 MiB (8 GiB class), `MemAvailable` ≈ 3.6 GiB beside the
predecessor stack, 48 GiB disk free, 16 GiB swap. **No core count is recorded
in those docs** — that is a documentation gap this section does not paper
over: the threads default 3 assumes a 4-core host, and the owner runs
`nproc` on the VPS and writes cores-minus-one (minimum 1) as a plain number
into `STT_THREADS` (see `deploy/env.example`; compose does not expand shell
formulas, and threads above the `STT_CPUS` quota only contend).
Compose caps for `stt`: `mem_limit 1g`, `mem_reservation 512m`,
`cpus "${STT_CPUS:-3.0}"` (keep ≥ `STT_THREADS`), `pids_limit 128` — the
reservation is the planning number beside the
predecessor stack; the limit is a ceiling, not an allocation.

| Model | File size | sha256 (upstream file, fetched 2026-12-16) | Measured on dind (4 CPU daemon, `-t 3`, caps as in compose; 6.8 s German clip) |
| --- | --- | --- | --- |
| `ggml-small-q5_1` (default) | 190085487 B (≈181 MiB) | `ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb` | direct 11.4 s (wav) / 10.9 s (webm); via BFF 9.9 s wall — RTF ≈1.5–1.7, i.e. **slower than realtime on dind** |
| `ggml-base-q8_0` (fallback) | 81768585 B (≈78 MiB) | `c577b9a86e7e048a0b7eada054f4dd79a56bbfa911fbdacf900ac5b567cbb7d9` (source URL: same HF path with `ggml-base-q8_0.bin`) | direct 2.0 s — RTF ≈0.3, realtime with margin; transcript of the smoke sentence was fully intelligible |

Interaction to know before choosing: the BFF's fixed 30 s deadline bounds
every transcription regardless of model, so even RTF 0.3 turns a 120 s
max-length recording into ≈36 s → `504 stt_timeout` (existing behaviour,
unchanged here; the UI keeps the blob and offers retry). Short dictations —
the normal case — fit comfortably at base-q8_0 speed and, on a
faster-per-core VPS, at small-q5_1 speed too. The owner smoke must measure
the target host, not dind.

### No audio persistence, and how it was verified

- BFF: streams through memory, writes nothing (existing tests).
- Sidecar: `--convert` writes the upload to a transient WAV under
  `--tmp-dir /tmp`, which compose mounts as a 128 MiB **tmpfs** on a
  `read_only` rootfs — RAM only, never a volume or image layer. On the
  success and read-failure paths the pinned server removes the temp file
  (verified live: `/tmp` empty after transcoding webm and wav clips). One
  honest residue: on the ffmpeg-failure path the pinned `server.cpp`
  returns without removing the temp file; any such residue stays in tmpfs
  and vanishes on container restart. It is never copied anywhere.
- Logs: whisper-server sets no httplib logger (no access log exists to
  enable) and prints only the upload filename (`audio.webm`), sample count,
  duration, thread count and language — plus, on the `--convert` path,
  ffmpeg's own stderr (stream metadata and the random temp filename, no
  audio content). No transcript text is printed (`print_realtime` is off).
  Verified live in the smoke container logs. Compose caps logs at
  10m×3 like the sibling sidecars.

### Residuals (accepted, documented)

1. **No authentication on the sidecar — acceptable only because of the
   network shape.** `POST /load` on the same port can swap the in-memory
   model to any filesystem path readable in the container (an invalid path
   exits the server; `restart: unless-stopped` bounds that), and limitless
   inference can be requested. The sidecar sits on `sttnet`, whose **only**
   members are `bff` and `stt`: the sole possible caller of `/load` or the
   inference path is the BFF itself, so reaching it already implies a BFF
   compromise. Hans (egress + agent shell network namespace), `documents`
   and the parked `code-host` are deliberately **not** members — that is
   why the sidecar must never join `backend` or `sidecars`. Never add
   members to `sttnet` or join it to a less-trusted network. The `/v1/...`
   inference path is shape, not a password.
2. **`language=en-US`-style hints degrade upstream** (table above); the UI
   sends `en`/`de` only.
3. **30 s BFF deadline vs 120 s max recording** (above) — pre-existing
   contract, unchanged.
4. **Failed-conversion residue can fill the `/tmp` tmpfs** (see "No audio
   persistence": the ffmpeg-failure path leaves its temp WAV behind; there
   is no upstream flag at the pinned commit to clean it up, and patching
   upstream is out of scope). Roughly five failed near-cap uploads fill
   128 MiB; conversions then fail while `GET /health` still answers 200
   (it reports model state only) — dictation dies silently until
   `docker compose … restart stt` clears the tmpfs. Enlarging the tmpfs
   would only delay the same end; a conversion-probing healthcheck would
   be theatre (it would transcribe silence every 30 s). Recovery is the
   documented restart; the residue never leaves RAM/tmpfs.

Route inventory of the pinned server (for completeness — only the two POST
routes are used by the BFF): `POST /v1/audio/transcriptions` (inference),
`POST /load` (model swap, residual 1), `GET /health` (compose healthcheck),
`GET /` (embedded HTML form page — the configured public path
`examples/server/public` is absent in the runtime image, so the built-in
default page is served), and `OPTIONS` on the inference path (empty 200).
The server answers with `Access-Control-Allow-Origin: *`, but that is
unreachable in practice: no published port exists, and the name `stt`
resolves only inside the compose networks.

### Owner smoke on a compose host (the residual manual check)

This environment's dind smoke (2026-12-16) proved: image build (incl.
model sha256), `GET /health` → `{"status":"ok"}`, direct
`POST /v1/audio/transcriptions` with `model=whisper-1` + `language=de` for
both WAV and browser-shaped `audio/webm` uploads, and the full BFF path
`POST /api/transcribe?language=de` → 200 with the German text (via the
server test harness pointed at the sidecar; `/api/info` advertised
dictation). Clip provenance here: no local TTS (`espeak-ng`/`flite` absent),
so the sentence was synthesized with Google Translate TTS (gTTS) into a
6.8 s WAV and re-encoded to webm/opus with ffmpeg — test-clip generation
only; no audio is sent to any cloud STT. German sentence:
"Hallo, dies ist ein kurzer deutscher Diktiertest. Wir prüfen die
Spracherkennung und die Dauer."

What dind could **not** prove is the latency criterion on the VPS. The
owner runs, on the deployment host:

```sh
nproc   # write cores-minus-one (minimum 1) as a NUMBER into STT_THREADS in .env if not 3; re-check MemAvailable
export HANS_ADMIN_PASSWORD=$(openssl rand -hex 16)   # throwaway, see 38-hans-deployment.md step 3
docker compose --profile hans -f compose.yaml -f compose.hans.yaml build stt
docker compose --profile hans -f compose.yaml -f compose.hans.yaml up -d stt
docker compose --profile hans -f compose.yaml -f compose.hans.yaml port stt 8090
#   expected: error / no mapping — `stt` publishes nothing (expose only)
# German clip on a workstation (espeak-ng + ffmpeg), or record ~10 s on a phone:
espeak-ng -v de -s 150 -w de-test.wav "Hallo, dies ist ein kurzer deutscher Diktiertest. Wir prüfen die Spracherkennung und die Dauer."
ffmpeg -y -i de-test.wav -c:a libopus de-test.webm
# Direct timing from inside the BFF container (an `sttnet` peer — the BFF is
# the sidecar's only peer). Start the stack first so `bff` exists, copy the
# clip in, then POST the exact BFF shape:
docker compose --profile hans -f compose.yaml -f compose.hans.yaml up -d bff
docker compose --profile hans -f compose.yaml -f compose.hans.yaml cp de-test.webm bff:/tmp/de.webm
docker compose --profile hans -f compose.yaml -f compose.hans.yaml exec -T bff node --input-type=module -e "
import { readFileSync } from 'node:fs';
const f = new FormData();
f.append('file', new Blob([readFileSync('/tmp/de.webm')], { type: 'audio/webm' }), 'audio.webm');
f.append('model', 'whisper-1'); f.append('language', 'de');
const t = Date.now();
const r = await fetch('http://stt:8090/v1/audio/transcriptions', { method: 'POST', body: f });
console.log(r.status, (Date.now() - t) + 'ms', await r.text());"
```

Acceptance on the host: transcript intelligible; the printed wall time ≤
clip duration for a typical dictation; then dictate once in the browser UI
(mic button present ⇒ `/api/info` enabled) and confirm the text lands in
the draft unsent. If the wall-time criterion fails, apply the base-q8_0
fallback above and re-run this smoke. Also confirm the sidecar is healthy
(`docker compose ... ps stt`) and `/tmp` holds no leftover files after a
transcription (`docker compose ... exec stt ls /tmp`).
