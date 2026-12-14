# Google Meet reference notes

**Target:** https://meet.google.com/
**Method:** bounded, read-only review of publicly served HTML plus public product documentation. No account, no authenticated room, no private API, no proprietary code was extracted.

> OpenMeet is an independent project. It is not affiliated with, endorsed by, or connected to Google.

## What could be observed

The public `meet.google.com` response is a marketing shell that hands off to a Google-account-gated JavaScript application. From that public surface:

- The landing page exposes a **"Join a meeting now"** panel.
- Meetings are addressed by a **human-readable code** in the form `abc-defg-hjk` (3-4-3 lowercase letters).
- Creating a meeting requires a signed-in Google account; joining by code/link is the low-friction path.
- The public feature surface advertises: video calls, screen sharing, chat, emoji reactions, effects/backgrounds, hand raise, live captions, noise cancellation, participant management, waiting-room approval, encryption, and (paid) recording/transcripts, polls, Q&A, and breakout rooms.
- Free tier limits referenced on the page: up to 100 participants for 60 minutes; 1:1 calls without a time limit.

Because the actual room is behind authentication and client-rendered, no room markup, signaling protocol, or media pipeline could be truthfully inspected. Static markup of the marketing page does not reveal room internals. This is recorded as a **bounded negative result**, not as proof of how Meet works internally.

## UX cues worth mirroring (public surface only)

| Cue | OpenMeet translation |
| --- | --- |
| Join by short code or link | 3-4-3 code plus `?code=` invite links |
| Green-room preview before joining | Lobby with camera preview, mic/cam toggles, name and avatar |
| Bottom control dock | Mic, camera, present, reactions, hand, effects, chat, people, settings, leave |
| Participant tiles with name + mic state | Tiles with avatar fallback, mic-off badge, host badge, speaking ring |
| Side panel for chat and people | Slide-over chat and participant panels |
| Copyable meeting code | One-click copy in lobby and room header |
| Emoji reactions | Whitelisted floating reactions broadcast to every peer |

## Feature parity scope for OpenMeet

| Capability | Meet (reference) | OpenMeet |
| --- | --- | --- |
| Video/audio calls | Yes | Yes, WebRTC peer-to-peer |
| Mic / camera toggles | Yes | Yes |
| Hand raise | Yes | Yes, broadcast state + badge |
| Emoji reactions | Yes | Yes, animated, whitelisted |
| Video filters / effects | Yes (effects, backgrounds) | Yes, real-time CSS filters broadcast to peers |
| Screen sharing | Yes | Yes, replaces outbound video track |
| Chat | Yes | Yes, peer-to-peer data channels |
| Multi-party | Yes (SFU) | Yes (full mesh, practical for small rooms) |
| Code-based joining | Yes | Yes, 3-4-3 code |
| Name-only entry | Google account for hosts | Yes, name only, no account at all |
| Persistent profile | Account-based | Name + avatar saved locally and reused in every meeting |
| Animated home | Marketing page | Yes |
| Menu | Yes | Slide-over menu with profile, preferences, install, about |
| PWA | Installable web app | Yes, manifest + service worker + offline shell |
| Recording / transcripts / captions | Paid features | Explicitly out of scope (documented limitation) |

## Architecture consequence

Meet can rely on Google's global SFU, TURN, and signaling infrastructure. OpenMeet runs with **no server operated by the user**, so it uses:

- a free public signaling broker (PeerJS cloud) only to exchange connection metadata;
- direct browser-to-browser WebRTC media (full mesh), with STUN for NAT traversal;
- no account, no database, no upload of meeting content.

This means OpenMeet is best for small meetings and ordinary home/office networks. Restrictive carrier-grade NATs can require a TURN server, which is a deployment choice documented in the README.
