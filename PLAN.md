# OpenMeet - Google Meet Clone

## Architecture
- **Signaling Server**: Node.js + WebSocket (Express + ws) - lightweight, runs on host's machine
- **Frontend**: Vanilla HTML/CSS/JS - SPA with hash routing
- **P2P**: WebRTC mesh topology (each peer connects to every other)
- **STUN**: Google's free STUN servers for NAT traversal
- **PWA**: Service worker + manifest for offline/progressive support

## Features
1. Video/audio calls via WebRTC
2. Mic on/off toggle
3. Camera on/off toggle  
4. Hand raise
5. Emojis/reactions
6. Video filters
7. Screen sharing
8. Chat
9. Multiple participants (mesh WebRTC)
10. Meeting code system
11. No sign-in - just name required
12. Persistent name config (localStorage)
13. Profile image
14. Animated home page
15. Meeting room UI
16. PWA support

## File Structure
```
openmeet/
├── package.json
├── server.js           # WebSocket signaling server
├── public/
│   ├── index.html      # Single-page app
│   ├── manifest.json   # PWA manifest
│   ├── sw.js           # Service worker
│   ├── css/
│   │   └── styles.css  # All styles
│   └── js/
│       ├── app.js      # Main app, routing, state
│       ├── webrtc.js   # WebRTC peer connection management
│       └── meeting.js  # Meeting room UI logic
└── README.md
```