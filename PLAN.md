# OpenMeet — implementation plan

A Google Meet-style meeting app with **no server to run**. Static files, peer-to-peer media, name-only entry.

## Architecture

| Layer | Choice | Why |
| --- | --- | --- |
| Hosting | Any static host (or `npm start` locally) | No application server, no database |
| Discovery | [PeerJS](https://peerjs.com/) public broker (`0.peerjs.com`) | Exchanges connection metadata only; zero setup for the host. Media never touches it |
| Media | WebRTC full mesh, host-anchored join | Each browser connects directly to every other browser |
| Join model | Host owns a deterministic peer ID derived from a 3-4-3 code; guests discover host, then connect to the roster directly | Short code, no lobby server |
| Identity | Name + optional avatar in `localStorage` | No sign-in; reused across every meeting |
| Offline shell | Service worker precache + manifest | Installable PWA |
| Tests | Node's built-in test runner for pure logic | No build step, no dependencies |

### Why not a local signaling server?

A WebSocket server on the host machine only works if every guest can reach that machine's port (LAN only, or port-forwarding/tunneling). PeerJS's public broker gives the same join-by-code experience from anywhere with no setup. Advanced users can point `js/config.js` at their own PeerJS-compatible server.

### Connection flow

1. Host generates a code on the home page and opens the lobby.
2. Host registers peer ID `openmeet-<code>`; guests register random IDs.
3. A guest opens a data connection + media call to the host.
4. The host replies with a roster of everyone currently connected.
5. The guest opens a data connection + media call to each roster member.
6. State (mic, camera, hand, filter, name, avatar) travels over data channels; track swaps handle screen sharing and device changes.
7. Leaving: a guest leaving just drops its links; the room continues. A host that
   leaves is asked whether to end the meeting for everyone — only an explicit end
   broadcasts `end`. If the host's tab reloads or blips instead, guests keep the
   room open and redial the host ID with backoff until it answers.

## Feature checklist

- [x] Animated home page with hero, menu, feature grid, how-it-works
- [x] FAQ section with accessible, animated disclosure rows
- [x] Contact section and footer link to jaorawalamufaddal7@gmail.com
- [x] Menu drawer: profile (name + photo), meetings, settings, about, contact
- [x] Two themes — dark (black and grey) and light (white and yellow), no purple
- [x] Theme switch in the header, the menu and the meeting settings, remembered
- [x] Permission dialog with platform-specific steps (iOS/Android/desktop)
- [x] Insecure-origin detection: phones on http:// are told the truth, not "allow permissions"
- [x] HTTPS dev server (`npm run cert`, `npm run start:https`) for phone testing
- [x] Mobile audio: tap-to-hear control, retried per participant
- [x] Name-only entry, persisted across meetings, editable in menu and lobby
- [x] Avatar upload, resized locally, persisted, shared in-call
- [x] New meeting with generated code; join by code or invite link
- [x] Pre-join lobby with camera preview, mic/cam toggles, device pickers
- [x] Full mesh WebRTC audio/video
- [x] Mic / camera toggles with broadcast state
- [x] Hand raise with badge and host attention banner
- [x] Emoji reactions (whitelisted) with floating animation
- [x] Video filters (CSS) applied for every participant in real time
- [x] Screen sharing with outbound track replacement
- [x] Chat over data channels, unread badge, system messages
- [x] Participants panel with per-peer state, host badge, invite copy
- [x] Pin tile, tile fullscreen, speaker detection
- [x] Meeting timer, copyable code, host/guest leave flow
- [x] Keyboard shortcuts (M, V, H, C, P, E, F)
- [x] Settings: mirror preview, sounds, device selection
- [x] PWA manifest, service worker, install flow, offline fallback
- [x] Responsive mobile layout, reduced-motion support, ARIA labels
- [ ] Recording / transcripts / live captions (documented out of scope)

## Files

```
index.html                    animated landing + profile + join + FAQ + contact
meeting.html                  lobby + meeting room
manifest.webmanifest          PWA manifest
sw.js                         service worker
css/base.css                  theme tokens (dark/light), reset, shared components
css/home.css                  landing page
css/room.css                  lobby + room
js/core.js                    pure logic (tested)
js/store.js                   localStorage profile/settings
js/config.js                  signaling + ICE overrides
js/theme.js                   dark/light resolution + toggles
js/avatar.js                  image validation + resize
js/ui.js                      DOM helpers, toasts, clipboard, audio cues
js/media.js                   camera/mic/screen/device management, permission state
js/mesh.js                    PeerJS mesh + data protocol
js/home.js                    landing page controller
js/room.js                    lobby + room controller, permission + sound prompts
js/tiles.js                   participant tiles: attach, badges, pin, playback retry
js/pwa.js                     install prompt + service worker registration
vendor/peerjs.min.js          vendored PeerJS
icons/                        generated PWA icons + icon sprite
scripts/serve.js              local static server, optional https
scripts/make-cert.js          local https certificate for phone testing
scripts/generate-icons.ps1    reproducible icon generation
tests/core.test.js            unit tests for core.js
tests/media.test.js           unit tests for the media controller
tests/theme.test.js           unit tests for theme resolution + toggles
tests/permission.test.js      unit tests for permission states + platform steps
docs/meet-reference.md        reference study + parity table
docs/releases/1.0.0/tdd-report.md  what the tests prove, with RED/GREEN evidence
README.md                     usage, limits, architecture
```

## Verification

1. `npm test` — pure logic (code normalization, names, filters, avatar safety, chat limits, signal parsing).
2. `npm start` → open two browser windows, create a meeting in one, join with the code in the other.
3. Exercise mic/cam, hand, reaction, filter, chat, screen share, tile pin/fullscreen, leave/end.
4. Confirm PWA installability and offline shell.
5. Check console errors, mobile layout, keyboard navigation.

## Security / privacy boundaries

- No accounts, no server-side storage; name/avatar stay in the browser and are shared directly with peers in the room.
- Incoming names, chat, and avatars are sanitized/validated before rendering (`textContent`, data-URL allowlist, length caps).
- Anyone with the code can join; there is no waiting room or password. Documented.
- Signaling metadata is handled by the public PeerJS broker; media is encrypted in transit by WebRTC (DTLS-SRTP).
- Practical room size is limited by mesh upload bandwidth (about 6–8 participants on a typical connection). TURN is required for some restrictive networks.
