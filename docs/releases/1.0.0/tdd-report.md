# OpenMeet 1.0.0 — TDD evidence report

Written per the `tdd-workflow` skill (Step 8). It records what the tests prove, the
commands that were actually run, and the gaps that remain.

- **Source plan:** [PLAN.md](../../../PLAN.md) (approved architecture + file checklist),
  reference study in [docs/meet-reference.md](../../meet-reference.md).
- **Test runner:** Node's built-in runner — `npm test` → `node --test "tests/**/*.test.js"`.
  No dependencies, no build step.
- **Branch:** `main`. Checkpoints: `727b557 chore: establish baseline`, `545c067 test: define core logic contract and RED checkpoint`, `fdd0f2d feat: implement tested core logic (GREEN 20/20)`, plus the feature commits listed under [Merge evidence](#merge-evidence).

## User journeys

1. As a host, I want a meeting code without signing up, so I can start a call in seconds.
2. As a guest, I want to join by code with just a name, so I never create an account.
3. As a participant, I want to mute, hide my camera, raise my hand, react, filter my
   video and share my screen, so I can take part the way I need to.
4. As someone with no camera or no permission, I want to join anyway and chat, so a
   missing device never blocks the meeting.
5. As a participant whose host reloaded their tab, I want to stay in the room and be
   reconnected, so a blip does not kick me out.
6. As a mobile user, I want the app to install and work offline for the shell, so it
   behaves like an app.
7. As a security-conscious user, I want incoming names, chat and avatars validated, so
   a peer cannot inject markup or an unsafe image.
8. As a visitor who dislikes glare, I want a dark theme of black and grey and a light
   theme of white and yellow, and I want my choice remembered.

## Task report

| Task | Execution summary | Command run | Observed result |
| --- | --- | --- | --- |
| Pure logic contract | Code normalization/generation, name + chat sanitizing, filter mapping, avatar data-URL safety, signal parsing | `npm test` | 20/20 pass (RED checkpoint `545c067`, GREEN `fdd0f2d`) |
| Media permission guard | A suppressed browser permission prompt must not hang the lobby | `npm test` | 5 cases pass; behavioral RED/GREEN below |
| Screen-share errors | Screen-share failures get screen-specific copy, not camera copy | `npm test` | pass |
| Device switching | Mic/camera swap keeps mute state, releases the old track, filters output devices | `npm test` | pass |
| Mesh host redial | A guest reconnects when the host's tab reloads | live two-tab run (below) | automatic reconnect, no user action |
| Room UI | Panel, toasts, hand banner, chat, pin, filters, dialogs | live two-tab run (below) | all behaviours confirmed |
| PWA | Service worker + shell usable over `127.0.0.1` | live tab run (below) | `openmeet-v3` active, all shell files cached |
| Themes | Two themes (dark = black/grey, light = white/yellow), system preference, remembered choice | `npm test` + live tabs | 15 cases pass; both themes verified in the browser |
| FAQ + contact | Animated FAQ disclosures and a contact card/footer using jaorawalamufaddal7@gmail.com | live tab | 7 items, reveal animation, mailto wired |
| Palette audit | No purple in any source file | `Select-String` sweep | zero purple hex/RGB values remain |
| Phone permissions | A permission dialog per platform, an insecure-origin diagnosis, and a receive-only fallback | `npm test` + live LAN origin | 17 cases pass; insecure and blocked dialogs verified live |
| Phone audio | Tap-to-hear control, retried per participant, re-offered when a later peer is blocked | harness + live room | `resumePlayback()` false→true on gesture; second peer re-notifies |
| One-way audio | A call answered before the microphone existed is rebuilt so the other side can hear | `npm test` + Mesh harness | `missingOutgoingKinds` 6 cases; `syncOutgoing()` repaired the silent call, left a healthy one alone |
| Late host | A guest who types the code before the host joins waits and is connected automatically | live two-tab | overlay *Waiting for the host*, then 2 tiles with no retyping |
| Join mode | A link can only join the room it names — never create a different one | `tests/join.test.js` | unit | 7 cases; invalid code + `host=1` opens no room |
| Shared host link | Opening the host's own URL on a second device joins as a guest automatically | live two-tab | URL loses `host=1`, role Guest, 2 tiles, host keeps its room |
| Code typing | Grouping never trims an over-long entry into a different valid code | `tests/join.test.js` + live form | 11 letters stay 11 and fail validation |
| HTTPS for phones | `npm run cert` + `npm run start:https` serving TLS on the LAN | `node scripts/serve.js --https` + TLS request | `status 200` over https for index.html |

### RED → GREEN evidence: the permission guard

Before the fix, `MediaController.init()` awaited `getUserMedia` directly. Observed live
in the in-app browser: the lobby sat on its static markup forever — buttons on their
HTML defaults, no toast, no device list, so the user could not tell what was wrong.

RED, pre-fix code path (guard disabled), with a `getUserMedia` that never settles:

```
pre-fix (no guard): init() never resolves -> lobby stays on its static markup
fixed (guard 150ms): {"ok":false,"error":"Camera and microphone did not respond. Check the permission prompt in your browser, then reload."}
```

GREEN after the fix, the same hanging request now gives up and the lobby reports it:

```
✔ gives up with a TimeoutError when the permission prompt never answers
✔ releases a stream that arrives after the timeout
```

### RED → GREEN evidence: host redial

Before the fix, a host reload left guests stranded — the guest stayed on one tile and
never reconnected (observed live; the debug trace showed the guest dialing once and the
peer-level `peer-unavailable` error tearing its room down). After the fix, the guest
reconnects on its own:

```
guest before host reload: 2 :: Sara (You),Husain
[guest sees] Host connection lost. Reconnecting…
guest after host rejoined: 2 :: Sara (You),Husain      (no user action, no ended overlay)
host after reconnect:      2 :: Husain (You),Sara
```

### RED → GREEN evidence: phone permissions

Live, on the LAN address (`http://192.168.1.7:4173`) — exactly what a phone sees:

```
secure: false, hasMediaDevices: false
title:  "This browser cannot share camera or microphone"   <- before the fix
```

That was wrong in the worst way: it blamed the browser for a rule the site broke.
Chrome removes `navigator.mediaDevices` entirely on an insecure origin, so a naive
"is the API there?" check reports *unsupported*. After the fix the origin is checked
first:

```
secure: false
title:  "A phone needs a secure (https) address"
message:"Browsers only allow camera and microphone on https://, or on localhost…"
steps:  ["Start the HTTPS dev server with npm run start:https …",
         "Or use a deployed https:// address …",
         "On the computer running the server, http://127.0.0.1:4173 counts as secure already."]
action: "Join without my camera"
```

On a secure origin with the permission already denied, the dialog switches to the
platform's own steps (`Click the padlock … → Allow → Reload`) and offers
*Reload and try again*.

### RED → GREEN evidence: phone audio

Live harness with a canvas stream and a stubbed `play()` rejection:

```
blockedNotified:     1      (room learns a remote stream was blocked)
resumeWhileBlocked:  false  (the control must stay visible)
resumeAfterGesture:  true   (a tap fixes it)
blockedNotifiedAgain: 2     (a later joiner re-opens the control)
```

Before the fix the prompt was permanently latched after the first block
(`playbackPromptShown`), so a participant who joined later never got their audio
started — the "my voice is not coming through" half of the report.

### RED → GREEN evidence: one-way audio

Reported as "my voice reaches the phone but the PC's voice does not reach the
phone". The transport was fine in both directions (a single peer connection
carries both), so the fault is the media description: PeerJS does not renegotiate
after `addTrack`, and the old code only ever *replaced* an existing sender. A host
that answered a call before its microphone was granted therefore stayed silent for
the rest of the meeting, while still receiving the phone.

Live harness against the real `Mesh` class, with a fabricated peer connection:

```
# call answered while our microphone was still being granted
repairsNeeded:      1
repairedCallPlaced: 1
status:             "Fixing a one-way audio or video connection…"

# a call that already carries our audio
repairsWhenHealthy: 0
callsWhenHealthy:   0

# we have no media at all
repairsWithoutMedia: 0
```

So a silent call is rebuilt (fresh offer with the new track), a healthy call is
left untouched, and nothing churns when there is nothing to send.

### RED → GREEN evidence: the code that "does not work"

The most common real cause is ordering: a host creates a meeting and reads the code
from the lobby, but the peer ID is only registered when **Join now** is pressed. The
guest's first dial then fails with `peer-unavailable`, and the old code treated that
as a fatal "no meeting found".

Live two-tab run — host parked in the lobby, guest enters the code and joins:

```
guest, 9s after joining:  overlay "Waiting for the host"
                          text "Waiting for the host to start the meeting…"
                          tiles 1, no ended overlay, Leave button available
host presses Join now
guest, 24s later:         overlay hidden
                          tiles 2 :: "Phone (You),Host PC"
```

No retyping, no reload, no false "no meeting found".

### RED → GREEN evidence: "it opened a different room"

Reported from a second phone (Android 15): entering the code opened an empty room
instead of the desktop's. A room is only generated in one place, and two paths fed
it a link it should have refused:

```
meeting.html?host=1&code=<anything that does not parse>
  before: extractMeetingCode() = ''  ->  generateMeetingCode()  -> a brand-new room
  after:  "That link is not a meeting code", no room, no code in the URL
```

The realistic trigger is the most copyable thing in the app — the host's own
address bar, which contains `&host=1`. Two devices then fight over one peer ID:

```
second device opens the host's URL and presses Join
  before: "That room is already open" modal + a manual Rejoin
  after:  host flag dropped, joins as a guest automatically
          URL  ?code=abc-twod-vce          (host=1 removed, autostart consumed)
          role Guest, 2 tiles :: "Phone 2 (You),Desktop"
          host unchanged: 2 tiles, role Host
```

A third path: an 11-letter entry used to be cut to 10 letters by the formatter,
silently becoming a *different valid code*.

```
typed  abc-defg-hijk  ->  before: field became "abc-defg-hij" and joined a stranger's room
                          after:  field stays "abc-defg-hijk", validation says it is not a code
```

## Test specification

| # | What is guaranteed | Test | Type | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| 1 | Meeting codes are normalized to `abc-defg-hij` and generated only from the safe alphabet | `tests/core.test.js` | unit | PASS | `npm test` |
| 2 | A meeting link never leaks host mode | `tests/core.test.js:meetingLink` | unit | PASS | `npm test` |
| 3 | Display names are trimmed, length-capped and stripped of control input | `tests/core.test.js:sanitizeName` | unit | PASS | `npm test` |
| 4 | Chat keeps line breaks, drops control input and caps size | `tests/core.test.js:sanitizeChatText` | unit | PASS | `npm test` |
| 5 | Only the whitelisted filters and reactions are accepted | `tests/core.test.js` | unit | PASS | `npm test` |
| 6 | An avatar must be a bounded base64 raster data URL — SVG and `javascript:` are rejected | `tests/core.test.js:isSafeAvatarDataUrl` | unit | PASS | `npm test` |
| 7 | Signaling payloads must be bounded JSON objects | `tests/core.test.js:parseSignal` | unit | PASS | `npm test` |
| 8 | A permission prompt that never answers fails with `TimeoutError` instead of hanging the lobby | `tests/media.test.js` | unit | PASS | `npm test` |
| 9 | A stream granted after the timeout is stopped, so the camera is not left on | `tests/media.test.js` | unit | PASS | `npm test` |
| 10 | With the guard disabled the controller waits indefinitely (documents the option) | `tests/media.test.js` | unit | PASS | `npm test` |
| 11 | Mic/camera report live only when a track exists and is switched on | `tests/media.test.js` | unit | PASS | `npm test` |
| 12 | Destroy releases the stream and clears both toggles | `tests/media.test.js` | unit | PASS | `npm test` |
| 13 | Screen sharing composes outbound audio + screen video and restores the camera on stop | `tests/media.test.js` | unit | PASS | `npm test` |
| 14 | Switching mic keeps the mute state and stops the previous track | `tests/media.test.js` | unit | PASS | `npm test` |
| 15 | Device errors are reported, never thrown; output devices are not offered as capture devices | `tests/media.test.js` | unit | PASS | `npm test` |
| 16 | Screen-share and camera failures get different, actionable messages | `tests/media.test.js` | unit | PASS | `npm test` |
| 17 | Two browsers form a room: both show 2 tiles with the right names and roster | manual, two tabs | E2E | PASS | `2 :: Husain (You),Sara` / `2 :: Sara (You),Husain` |
| 18 | Chat reaches peers, raises an unread badge, and clears it when the panel opens | manual, two tabs | E2E | PASS | badge `1` → hidden, message text visible |
| 19 | Hand raise shows the host banner; *Lower all* lowers it everywhere | manual, two tabs | E2E | PASS | `Sara raised a hand · Lower all` → banner hidden, guest label back to `Raise hand` |
| 20 | A remote participant's filter is applied to their tile | manual, two tabs | E2E | PASS | guest `noir` → host tile filter `grayscale(1) contrast(1.15)` |
| 21 | Tiles attach live video, mirror self-view, show mic/hand/host badges, and clear on stream loss | temporary synthetic-media harness (deleted) | unit-in-browser | PASS | 3 tiles, `readyState 4`, `320px`, `is-on`, per-tile filters, badges, pin/unpin, `removePeer` drops the tile |
| 22 | The panel behaves as a bottom sheet below 900 px and is inert when closed | manual, 794×574 viewport | E2E | PASS | `y=126 h=448 w=794`, `border-top 1px`, radius `20px`; closed `translateY(456px)`, hit test lands on the tile behind |
| 23 | Toasts never cover the dock or the open sheet | manual, measured | E2E | PASS | dock top 496 vs toast bottom 478; sheet open → toast top 76 |
| 24 | A guest reconnects on its own after the host's tab reloads | manual, two tabs | E2E | PASS | timeline above |
| 25 | Explicitly ending from the host closes the room for guests; a guest leaving does not disturb the host | manual, two tabs | E2E | PASS | guest `The host ended the meeting`; host stayed with 1 tile when the guest left |
| 26 | Keyboard shortcuts M/V/H/C/P/R/F work and Escape closes overlays | manual + `press` | E2E | PASS | `R` tray `aria-expanded=true`, `C` opens chat, `Esc` closes, `P` reports a blocked screen share, `F` requests fullscreen |
| 27 | The PWA shell registers and precaches completely | manual | E2E | PASS | `active: activated`, cache `openmeet-v3`, 0 missing |
| 28 | Pages render with no console errors and no horizontal overflow | manual, home/lobby/room | E2E | PASS | `messages: []` on all three tabs; `overflowX: false` |
| 29 | Dark theme resolves to black and grey, light theme to white and yellow | `tests/theme.test.js` | unit | PASS | `--bg #08090b` / `#ffffff`, `--accent #e7e9ed` / `#ffc700` |
| 30 | Only `dark` and `light` are accepted; anything else falls back | `tests/theme.test.js` | unit | PASS | `isTheme`, `resolveTheme`, `themeColorFor` cases |
| 31 | A first-time visitor follows the operating system and stores nothing | `tests/theme.test.js` | unit | PASS | `loadSettings().theme === ''` after `initTheme` with a light system |
| 32 | An explicit choice outranks the system, and is remembered | `tests/theme.test.js` | unit | PASS | toggle click → `dataset.theme` flips + `theme: 'light'` persisted |
| 33 | The browser chrome colour and both toggles follow the applied theme | `tests/theme.test.js` | unit | PASS | `meta[theme-color]` `#ffffff`/`#08090b`, `aria-pressed`, button label |
| 34 | No purple remains anywhere in the palette | palette sweep + screenshots | review | PASS | zero matches; both themes reviewed in the browser |
| 35 | FAQ rows disclose with animation and are keyboard reachable | live tab | E2E | PASS | 7 `<details>`, marker rotates 45°, answer opacity 1, reveal 5/7 on scroll |
| 36 | Contact address is reachable and copyable | live tab | E2E | PASS | mailto in hero card, footer, menu and room settings |
| 37 | A phone on `http://` is told about HTTPS, not told to allow permissions | `tests/permission.test.js` + LAN tab | unit + E2E | PASS | insecure wins even when `mediaDevices` is missing |
| 38 | Blocked permissions show steps that exist on that platform | `tests/permission.test.js` | unit | PASS | iOS "Website Settings", Android/desktop "padlock → Permissions" |
| 39 | iPadOS Safari, which claims to be a Mac, is detected as iOS | `tests/permission.test.js` | unit | PASS | UA + `maxTouchPoints` hints |
| 40 | `init()` never asks for media on an insecure origin, and says why | `tests/media.test.js` | unit | PASS | `code: 'insecure'`, `getUserMedia` call count 0 |
| 41 | `init()` reports codes the UI can map to states (ok/blocked/timeout/insecure/unsupported) | `tests/media.test.js` | unit | PASS | all mapped by `permissionStateFromError` |
| 42 | The permission dialog asks, blocks, reloads or dismisses per state | live tabs | E2E | PASS | button disables to "Waiting for permission…", state updates after the answer |
| 43 | Joining without media still works from the dialog | live two-tab room | E2E | PASS | 2 tiles, names, chat, notice visible, no console errors |
| 44 | Blocked remote audio offers a control, and a tap starts it | harness + `resumePlayback` | unit-in-browser | PASS | `false` → `true`, video unpaused |
| 45 | A later participant being blocked re-opens the control | harness | unit-in-browser | PASS | second notification counted |
| 46 | `npm run start:https` serves the app over TLS | TLS request with a self-signed cert | E2E | PASS | `status 200`, `text/html`, 30 KB |
| 47 | A call missing the microphone we now have is detected | `tests/mesh.test.js` | unit | PASS | `missingOutgoingKinds` returns `['audio']` |
| 48 | A call that already carries our tracks is never churned | `tests/mesh.test.js` + harness | unit | PASS | no missing kinds, 0 repairs, 0 calls |
| 49 | A silent call is rebuilt with a fresh offer | Mesh harness | unit-in-browser | PASS | `repairedCallPlaced: 1`, status text emitted |
| 50 | A guest who arrives before the host waits instead of failing | live two-tab | E2E | PASS | *Waiting for the host*, then 2 tiles after Join now |
| 51 | The waiting state can be left without closing the tab | live tab | E2E | PASS | Leave button on the connecting overlay |
| 52 | A participant with no microphone is told others cannot hear them | live tab | E2E | PASS | error toast on joining without an audio track |
| 53 | A link naming a room never creates a different room | `tests/join.test.js` | unit | PASS | `resolveJoinMode` → `invalid` for bad codes |
| 54 | A bare host launch still starts a new meeting | `tests/join.test.js` | unit | PASS | `{mode:'host', code:''}` |
| 55 | The host's own URL opened elsewhere joins as a guest, automatically | live two-tab | E2E | PASS | `host=1` removed, `autostart` consumed, role Guest, 2 tiles |
| 56 | Over-long code entry is never trimmed into a valid code | `tests/join.test.js` + live form | unit + E2E | PASS | 11 letters preserved, validation error shown |
| 57 | `?new=1` with a code opens that meeting, not a new one | live tab | E2E | PASS | stays on `index.html`, field prefilled |
| 58 | Typing in the join field cancels the shortcut auto-start | code path + unit of the guard | review | PASS | `input`/`pointerdown` sets the cancel flag before the 320 ms timer |

## Coverage

`npm run test:coverage` → `node --test --experimental-test-coverage`:

```
file       | line % | branch % | funcs % | uncovered lines
config.js  | 100.00 |   100.00 |  100.00 |
core.js    |  99.30 |    95.81 |  100.00 | 354-355 539-540
media.js   |  88.30 |    75.19 |   86.84 | 214-220 222-230 240-253 276-280 322-323 337-341 345-349 368-369 373-375 424
store.js   |  78.69 |    45.45 |   62.50 | 37-40 43-44 49-54 62-67 75-80 121-122
theme.js   | 100.00 |    95.83 |  100.00 |
all files  |  93.58 |    84.73 |   90.59 |
```

Test totals: **94 tests, 22 suites, 94 pass, 0 fail** (~0.7 s).

### Known gaps (deliberate)

- **`js/mesh.js`, `js/tiles.js`, `js/room.js`, `js/home.js`, `js/ui.js`, `js/avatar.js`,
  `js/sw.js` have no unit tests.** They are DOM/WebRTC/PeerJS-bound; the modules are
  covered by the manual E2E rows above instead. Rows 17–28 and 34–36 are the substitute
  evidence, and are honest about being manual.
- **`media.js:126-200` (`init`) and `215-221` (`_bindDeviceListener`)** need a browser's
  device stack; the guard they depend on is unit tested.
- **`store.js` branches for a throwing or missing `localStorage`** are hard to reach in
  Node (the module already degrades to memory), so its coverage reads low.
- **CSS is not unit tested.** Theme correctness is asserted through computed styles in
  the browser instead (`--bg`, `--accent`, button colours, tile ink) plus screenshots.
- **Real camera, microphone and phone hardware were never available here.** The
  permission states were verified by origin (secure vs LAN http) and by unit tests;
  the report does not claim a real phone call was made.
- **Screen sharing, recording and true device hot-swap were not exercised end-to-end**
  in this environment: the test browser denies both camera and screen capture, so those
  paths were verified at unit level only (rows 13, 26) plus the blocked-permission copy.
- **Dark/light was reviewed in Chromium only.** Safari, Firefox and mobile rendering of
  the yellow accent are unverified.
- **The in-app browser has no camera/mic permission**, so the real-media E2E run used the
  synthetic-media harness (row 21) or joined without media (rows 17–20, 22–26).

## Merge evidence

All RED/GREEN detail above is preserved here and in the commit bodies, so squashing the
feature commits keeps the proof readable.

- `727b557` chore: baseline
- `545c067` test: core logic contract + RED checkpoint
- `fdd0f2d` feat: tested core logic (GREEN 20/20)
- feature commits for the app shell, behaviour, media tests and docs (see `git log`)

Reproduce everything in this report with:

```bash
npm test
npm run test:coverage
npm start   # then open two windows against http://127.0.0.1:4173
```
