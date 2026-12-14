# OpenMeet

A Google Meet–style meeting app that runs **entirely from the browser**. There is no
application server, no database and no build step: static files, WebRTC media sent
directly between participants, and a short code to join.

```
Host: create a meeting -> gets abc-defg-hij -> shares the code
Guest: opens the link, types a name, joins
Media: browser-to-browser (peer-to-peer), never through a server
```

## Quick start

```bash
npm start          # static server on http://127.0.0.1:4173
```

Then open the URL, choose **New meeting**, and share the code. Open a second
browser window (or another device on the same origin) and join with the code.

Any static host works just as well (GitHub Pages, Netlify, S3, nginx…). If you
host it on a real domain, serve it over **HTTPS** — WebRTC and service workers
require a secure context. `localhost` and `127.0.0.1` are trusted exceptions.

```bash
npm test           # unit tests (Node's built-in runner, no dependencies)
npm run test:coverage
```

## What it does

- **Meetings** — code-based join (`abc-defg-hij`), invite links, no sign-in, name
  required and remembered across meetings.
- **Video calls** — full-mesh audio/video, mic and camera toggles, device pickers,
  self-view mirror, speaker highlight, tile pin, tile fullscreen.
- **Participation** — raise hand (with a host banner and *Lower all*), eight emoji
  reactions, per-participant CSS video filters, screen sharing, chat with unread
  count and system messages, participants panel, meeting timer.
- **Profiles** — name plus an optional avatar, resized locally to a 192 px WebP data
  URL and shared with the room. No accounts.
- **Two themes** — dark is black and grey, light is white and yellow. It starts on
  your operating system's preference, and the switch in the header, the menu or the
  meeting settings remembers what you pick. No purple anywhere in the palette.
- **A real front page** — animated hero, feature grid, how-it-works, an FAQ built
  from accessible `<details>` rows, and a contact card with the address below.
- **PWA** — installable, offline shell, install button, app icons for every platform.
- **Accessibility** — keyboard shortcuts (`M`, `V`, `H`, `C`, `P`, `R`, `F`), ARIA
  labels and pressed states, `prefers-reduced-motion` support, screen-reader
  friendly dialogs.
- **Responsive** — the side panel becomes a bottom sheet on small screens; the dock
  reflows instead of overflowing.

## Themes

| | Dark | Light |
| --- | --- | --- |
| Background | black `#08090b` | white `#ffffff` |
| Accent | silver `#e7e9ed` | yellow `#ffc700` |
| Ink on accent | near-black | near-black |

Every colour is a token in [css/base.css](css/base.css); a theme is a token swap on
`<html data-theme="dark|light">`, so no component hard-codes a colour. Status
colours (live green, warning amber, leave red) stay semantic in both themes.

The theme is applied by a four-line inline script in each page's `<head>` before the
first paint — no flash of the wrong theme — and
[js/theme.js](js/theme.js) takes over afterwards. A first-time visitor follows the
system preference; the moment they use a toggle the choice is stored and outranks it.

## Contact

Questions, bugs or a deployment that needs TURN configured:
**jaorawalamufaddal7@gmail.com** — also linked from the page footer, the landing-page
contact card, the menu drawer and the meeting settings dialog.

## How it works

| Layer | Choice | Why |
| --- | --- | --- |
| Hosting | Any static host | Nothing to run, nothing to maintain |
| Discovery | [PeerJS](https://peerjs.com/) public broker (`0.peerjs.com`) | Exchanges connection metadata only, so joining needs zero setup |
| Media | WebRTC full mesh | Audio/video travel directly between browsers |
| Identity | `localStorage` | Name/avatar persist without accounts |
| Offline | Service worker precache + manifest | Installable app shell |

The signaling broker only introduces peers to each other (SDP/ICE). Audio, video,
chat and reactions go straight between browsers and are encrypted in transit by
WebRTC (DTLS-SRTP).

**Join flow**

1. The host claims the deterministic peer ID `openmeet-<code>`.
2. A guest registers a random ID and dials the host.
3. The host answers with the current roster and state.
4. The guest dials every roster member; for guest-to-guest pairs the
   lexicographically smaller peer ID initiates, which prevents double connections.
5. Mic/camera/hand/filter/name changes travel over the data channel. Screen sharing
   swaps the outbound video track, so no renegotiation of the room is needed.
6. If the host's connection drops (reload, Wi-Fi blip), guests keep the room and
   redial the host ID with backoff for about 30 seconds.

**Leave vs end** — a guest leaving only closes its own links; the room keeps going.
A host leaving is asked whether to end the meeting for everyone, and only that
explicit end closes the room for the other participants.

## Using a private broker or TURN

Both live in [js/config.js](js/config.js):

```js
peer: { host: '0.peerjs.com', port: 443, path: '/', secure: true, key: 'peerjs' },
iceServers: [
  { urls: 'stun:stun.l.google.com:19302' },
  // Add TURN here for restrictive networks:
  // { urls: 'turn:turn.example.com:3478', username: 'user', credential: 'secret' },
],
```

STUN alone covers most home and office networks. Without TURN, two participants
behind strict carrier-grade NAT (some mobile networks, locked-down corporate
Wi-Fi) may fail to connect — the app will say so instead of hanging silently.

## Browser support

Chrome, Edge, Firefox and Safari (desktop and mobile). Requirements: WebRTC,
ES modules, and `localStorage`. Service-worker installation needs HTTPS or
loopback. No Internet Explorer support.

## Project layout

```
index.html                  landing page: menu, profile, join/create, FAQ, contact
meeting.html                pre-join lobby + meeting room
sw.js, manifest.webmanifest PWA shell and install metadata
css/base.css                theme tokens (dark + light), reset, shared components
css/home.css, css/room.css  landing page / lobby + room
js/core.js                  pure logic (validated + unit tested)
js/config.js                broker, ICE, media constraints
js/store.js                 profile + settings persistence
js/theme.js                 dark/light resolution, toggles, browser chrome colour
js/avatar.js                image validation, resize to WebP
js/ui.js                    DOM helpers, toasts, clipboard, sound cues
js/media.js                 camera/mic/screen/device management
js/mesh.js                  PeerJS mesh and the data protocol
js/home.js, js/room.js      page controllers
js/tiles.js                 participant tiles: attach, badges, pin, speaking
js/pwa.js                   install prompt + service worker registration
icons/sprite.svg            icon sprite (sun/moon/mail included)
scripts/serve.js            zero-dependency static server
scripts/generate-icons.ps1  reproducible PWA icon generation
tests/                      unit tests for pure logic, the media guard and themes
docs/meet-reference.md      reference study of Google Meet + parity table
docs/releases/1.0.0/tdd-report.md  what the tests prove, with evidence
```

## Tests

`npm test` runs Node's built-in runner over `tests/**/*.test.js` (52 tests):

- `tests/core.test.js` — code normalization and generation, name and chat
  sanitizing, filter mapping, avatar data-URL safety, bounded signal parsing.
- `tests/media.test.js` — the permission-prompt guard (a suppressed prompt must not
  hang the lobby), mic/camera live state, screen sharing, device switching, teardown.
- `tests/theme.test.js` — theme names and resolution, the stored choice, the toggle
  wiring, and the system-preference listener.

Coverage of the pure and state modules: core 98.7% lines, theme 100%, store 78.7%,
config 100%. Browser-only code (mesh, tiles, room, UI) is verified by hand against a
running two-browser session; the evidence for the current build is in
[docs/releases/1.0.0/tdd-report.md](docs/releases/1.0.0/tdd-report.md).

To instrument the app by hand:

```bash
npm start
# open http://127.0.0.1:4173, create a meeting, join from a second window
```

## Known limits

- **No recording, transcripts or live captions.** Media is peer-to-peer, so there is
  no server position from which to record. (Deliberate: recording a call without a
  visible indicator is worse than not offering it.)
- **Full mesh, so the room size is bounded by upload bandwidth.** About 6–8
  participants on a typical connection; the app warns beyond eight.
- **TURN is required for some networks.** See above.
- **Service worker updates apply on the next load** (stale-while-revalidate): the
  first load after a deploy can still run the previous JS/CSS, the second is current.
- **Guests stop retrying a host that stayed away for about a minute** (four backoff
  attempts). Reload and enter the code again to rejoin.
- **Anyone with the code can join.** There is no waiting room, password or
  moderation, by design.
- **The meeting code is public knowledge to the peers involved** and the ID scheme
  is predictable; treat codes like room keys and rotate by starting a new meeting.
- **The light theme is not a "dim" mode.** It is a full white-and-yellow theme; if you
  want less glare in a dark room, use the dark theme instead.

## Privacy

- No accounts, no server-side storage, no analytics, no third-party scripts beyond
  Google Fonts and the PeerJS broker.
- Names, chat and avatars stay in the browsers involved and are only shared with the
  participants in the room. Your theme choice stays in `localStorage`.
- Incoming text is rendered with `textContent`; avatars are validated data URLs
  (SVG and script URLs rejected) and size-capped; signal payloads are JSON-parsed
  with a 512 KB ceiling.
- Camera and microphone are only requested once, from the lobby, and are released
  when you leave or close the tab.
