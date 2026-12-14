import { CONFIG } from './config.js';
import {
  filterCss,
  isAllowedReaction,
  isSafeAvatarDataUrl,
  missingOutgoingKinds,
  sanitizeChatText,
  sanitizeName,
} from './core.js';

/**
 * Full-mesh PeerJS room.
 *
 * Topology rules (they matter — they prevent duplicate connections):
 *  - The host owns the deterministic ID `openmeet-<code>` and never initiates.
 *  - A guest always initiates to the host.
 *  - For two guests, the lexicographically smaller peer ID initiates.
 *
 * Data protocol (JSON over reliable data channels):
 *   hello, roster, peer-joined, state, chat, react, lower-hands, rename, bye, end
 */

/** Backoff for a guest redialing its host: 1.5s, 4s, 9s, 18s. */
const HOST_REDIAL_DELAYS = Object.freeze([1_500, 4_000, 9_000, 18_000]);
/** How long each background redial waits before moving to the next delay. */
const HOST_REDIAL_TIMEOUT_MS = 9_000;
export class Mesh {
  /**
   * @param {{
   *   code: string,
   *   hostId: string,
   *   isHost: boolean,
   *   identity: {name: string, avatar: string},
   *   media: import('./media.js').MediaController,
   * }} options
   */
  constructor({ code, hostId, isHost, identity, media }) {
    this.code = code;
    this.hostId = hostId;
    this.isHost = isHost;
    this.identity = { name: sanitizeName(identity?.name), avatar: identity?.avatar || '' };
    this.media = media;
    this.peer = null;
    this.myId = '';
    this.destroyed = false;

    /** @type {Map<string, PeerState>} */
    this.peers = new Map();
    /** @type {Map<string, (payload: any) => void>} */
    this.listeners = new Map();

    this._hostTimer = 0;
    this._reconnectTimer = 0;
    this._stateTimer = 0;
    this._redialTimer = 0;
    this._redialAttempt = 0;
    this._hostConn = null;
    this._pendingRoster = [];
    /** Set when the host explicitly ended the room, so we stop redialing. */
    this.ended = false;
    /** A guest that has never reached the host is "waiting", not "reconnecting". */
    this._everReachedHost = false;
    /** Mirror of the local room state, kept here so every hello/state message is complete. */
    this.handRaised = false;
    this.currentFilter = 'none';
  }

  /** @param {string} event @param {(payload: any) => void} handler */
  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
    return this;
  }

  /** @param {string} event @param {any} [payload] */
  emit(event, payload) {
    const handlers = this.listeners.get(event);
    if (!handlers) return;
    for (const handler of handlers) {
      try {
        handler(payload);
      } catch (error) {
        // A listener bug must not take down the mesh.
        console.error('[OpenMeet] listener failed', event, error);
      }
    }
  }

  /** Create the Peer and wait until it is registered with the broker. */
  start() {
    if (typeof window === 'undefined' || !window.Peer) {
      this.emit('error', {
        message: 'The signaling library did not load. Reload the page and try again.',
        fatal: true,
      });
      return Promise.reject(new Error('PeerJS missing'));
    }

    const options = {
      debug: CONFIG.peer.debug,
      host: CONFIG.peer.host,
      port: CONFIG.peer.port,
      path: CONFIG.peer.path,
      secure: CONFIG.peer.secure,
      key: CONFIG.peer.key,
      config: { iceServers: CONFIG.iceServers.map((server) => ({ ...server })) },
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = this.isHost ? new window.Peer(this.hostId, options) : new window.Peer(options);
      this.peer = peer;

      const fail = (message) => {
        if (settled) {
          this.emit('error', { message, fatal: true });
          return;
        }
        settled = true;
        window.clearTimeout(this._hostTimer);
        reject(new Error(message));
      };

      peer.on('open', (id) => {
        if (this.destroyed) return;
        this.myId = id;
        window.clearTimeout(this._hostTimer);
        if (!settled) {
          settled = true;
          resolve(id);
        }
        this.emit('open', { id, host: this.isHost });
        if (!this.isHost) this._dialHost();
      });

      peer.on('connection', (conn) => this._handleIncomingConnection(conn));
      peer.on('call', (call) => this._handleIncomingCall(call));

      peer.on('error', (error) => {
        const type = error?.type || '';
        const namesHost = String(error?.message || '').includes(this.hostId);
        // "peer-unavailable" for the host usually just means it has not finished
        // registering — a host still in the lobby, a slow broker, a reload. Wait
        // and retry instead of telling the guest the code is wrong.
        if (type === 'peer-unavailable' && !this.isHost && (namesHost || this._redialAttempt > 0)) {
          window.clearTimeout(this._hostTimer);
          this._scheduleRedial();
          return;
        }
        const message = describePeerError(error);
        this.emit('error', { message, fatal: fatalPeerError(error), code: type });
        if (!settled) fail(message);
      });

      peer.on('disconnected', () => {
        if (this.destroyed) return;
        this.emit('status', { message: 'Signaling connection dropped. Reconnecting…' });
        window.clearTimeout(this._reconnectTimer);
        this._reconnectTimer = window.setTimeout(() => {
          if (this.destroyed || !this.peer) return;
          try {
            this.peer.reconnect();
          } catch {
            this.emit('error', { message: 'Could not reconnect to the signaling service.', fatal: true });
          }
        }, 1200);
      });

      peer.on('close', () => {
        if (this.destroyed) return;
        this.emit('error', { message: 'The signaling connection closed.', fatal: true });
      });
    });
  }

  /* ------------------------------------------------------------------ guests */

  /**
   * Dial the host. A quiet dial is a background retry: it does not raise a fatal
   * error, it schedules the next attempt instead.
   * @param {{quiet?: boolean}} [options]
   */
  _dialHost({ quiet = false } = {}) {
    if (this.destroyed || this.isHost || this.ended) return;
    const state = this._ensurePeer(this.hostId, { host: true, name: 'Host' });
    state.dialedByUs = true;
    this._connectAndCall(this.hostId, { host: true });

    window.clearTimeout(this._hostTimer);
    this._hostTimer = window.setTimeout(() => {
      if (this.destroyed || this.ended) return;
      const current = this.peers.get(this.hostId);
      if (current?.conn?.open) return;
      if (quiet) {
        this._scheduleRedial();
        return;
      }
      // A first dial that times out means "not there yet", not "wrong code": the
      // host may still be in the lobby or a slow broker may be catching up.
      this._scheduleRedial();
    }, quiet ? HOST_REDIAL_TIMEOUT_MS : CONFIG.hostConnectTimeoutMs);
  }

  /**
   * A guest whose host connection dropped retries a few times. Without this a
   * host reload, Wi-Fi blip or sleeping laptop leaves guests stranded. The same
   * budget covers a first join, so a host who has not pressed "Join now" yet no
   * longer makes the code look broken.
   */
  _scheduleRedial() {
    if (this.destroyed || this.isHost || this.ended) return;
    if (this._redialAttempt >= HOST_REDIAL_DELAYS.length) {
      if (!this._everReachedHost) {
        this.emit('error', {
          message:
            'Could not reach that meeting. Check the code, and make sure the host has clicked "Join now" so the room is live.',
          fatal: true,
          code: 'peer-unavailable',
        });
        return;
      }
      this.emit('status', {
        message: 'The host has left. You can keep talking with everyone still here.',
      });
      return;
    }
    const delay = HOST_REDIAL_DELAYS[this._redialAttempt];
    const first = this._redialAttempt === 0;
    this._redialAttempt += 1;
    // One message per outage; the later attempts stay quiet.
    if (first) {
      this.emit('status', {
        message: this._everReachedHost
          ? 'Host connection lost. Reconnecting…'
          : 'Waiting for the host to start the meeting…',
        waiting: !this._everReachedHost,
      });
    }
    window.clearTimeout(this._redialTimer);
    this._redialTimer = window.setTimeout(() => {
      const existing = this.peers.get(this.hostId);
      if (this.destroyed || this.ended || existing?.conn?.open) return;
      this._dialHost({ quiet: true });
    }, delay);
  }

  /** True while a guest is trying to get its host back. */
  get isRetryingHost() {
    return !this.isHost && this._redialAttempt > 0 && !this.peers.get(this.hostId)?.conn?.open;
  }

  /** A healthy host connection: forget earlier failed redials. */
  _resetRedial() {
    window.clearTimeout(this._redialTimer);
    this._redialAttempt = 0;
    this._everReachedHost = true;
  }

  /** @param {any} conn */
  _handleIncomingConnection(conn) {
    const id = conn.peer;
    const metadata = conn.metadata || {};
    const state = this._ensurePeer(id, {
      name: sanitizeName(metadata.name),
      avatar: isSafeAvatarDataUrl(metadata.avatar) ? metadata.avatar : '',
      host: id === this.hostId,
    });
    state.conn = conn;
    if (id === this.hostId) {
      this._hostConn = conn;
      window.clearTimeout(this._hostTimer);
      this._resetRedial();
    }

    conn.on('open', () => {
      // Always greet; the other side needs our identity even if metadata was lost.
      this._sendTo(id, {
        t: 'hello',
        name: this.identity.name,
        avatar: this.identity.avatar,
        host: this.isHost,
      });
      this._sendState(id);
      this.emit('peer', this._publicPeer(id));
    });

    this._bindConnection(id, conn);

    // A guest that receives an incoming connection from another guest only
    // answers; the initiator owns the media call.
  }

  _handleIncomingCall(call) {
    const id = call.peer;
    const metadata = call.metadata || {};
    const state = this._ensurePeer(id, {
      host: id === this.hostId,
      name: sanitizeName(metadata.name),
      avatar: isSafeAvatarDataUrl(metadata.avatar) ? metadata.avatar : '',
    });
    state.call = call;

    const stream = this.media.getOutboundStream();
    try {
      if (stream) call.answer(stream);
      else call.answer();
    } catch (error) {
      console.error('[OpenMeet] could not answer call', error);
    }

    call.on('stream', (remoteStream) => {
      if (this.destroyed) return;
      state.stream = remoteStream;
      this.emit('stream', { id, stream: remoteStream });
      this.emit('peer', this._publicPeer(id));
    });
    call.on('close', () => {
      // A repaired call replaces the old one; the stale close must not wipe the
      // state that the new call just installed.
      if (state.call !== call) return;
      this._dropPeer(id, 'call-closed');
    });
    call.on('error', (error) => {
      this.emit('error', { message: `Media connection failed: ${error?.message || 'unknown error'}`, fatal: false });
    });

    this.emit('peer', this._publicPeer(id));
  }

  /* ------------------------------------------------------------- connections */

  /**
   * Open a data connection and a media call to `id`.
   * @param {string} id
   * @param {{host?: boolean, name?: string, avatar?: string}} [info]
   */
  _connectAndCall(id, info = {}) {
    if (!this.peer || id === this.myId || this.destroyed) return;
    const state = this._ensurePeer(id, info);
    if (state.conn?.open) return;
    if (state.conn) {
      // A previous attempt never opened (host not up yet, network blip). Retire
      // it, otherwise it would block every later dial.
      const stale = state.conn;
      stale.__openmeetStale = true;
      try {
        stale.close();
      } catch {
        /* already closed */
      }
      state.conn = null;
    }

    let conn;
    try {
      conn = this.peer.connect(id, {
        reliable: true,
        serialization: 'json',
        metadata: { name: this.identity.name, avatar: this.identity.avatar },
      });
    } catch (error) {
      this.emit('error', { message: 'Could not open a connection to that participant.', fatal: false });
      return;
    }

    state.conn = conn;
    this._bindConnection(id, conn);

    conn.on('open', () => {
      window.clearTimeout(this._hostTimer);
      if (id === this.hostId) this._resetRedial();
      this._sendTo(id, {
        t: 'hello',
        name: this.identity.name,
        avatar: this.identity.avatar,
        host: this.isHost,
      });
      this._sendState(id);
      this.emit('peer', this._publicPeer(id));
      this._callPeer(id);
    });

    conn.on('error', () => {
      this.emit('error', { message: 'A participant connection failed.', fatal: false });
    });
  }

  /**
   * @param {string} id
   * @returns {boolean} whether a call was placed
   */
  _callPeer(id) {
    if (!this.peer || this.destroyed) return false;
    const stream = this.media.getOutboundStream();
    const state = this._ensurePeer(id, {});
    if (state.call) return false;

    try {
      // An empty stream still opens a receive-only connection, so a guest who
      // joined without a camera can hear and see everyone else.
      const call = this.peer.call(id, stream || new MediaStream(), {
        metadata: { name: this.identity.name, avatar: this.identity.avatar },
      });
      state.call = call;
      call.on('stream', (remoteStream) => {
        if (this.destroyed) return;
        state.stream = remoteStream;
        this.emit('stream', { id, stream: remoteStream });
        this.emit('peer', this._publicPeer(id));
      });
      call.on('close', () => {
        // Same guard as the answering side: ignore the close of a call that has
        // already been replaced by a repaired one.
        if (state.call !== call) return;
        state.stream = null;
        state.call = null;
        this.emit('peer', this._publicPeer(id));
      });
      call.on('error', () => {
        this.emit('status', { message: 'Media connection had trouble; audio may drop.' });
      });
      return true;
    } catch {
      this.emit('error', { message: 'Media connection could not start.', fatal: false });
      return false;
    }
  }

  /** @param {string} id @param {any} conn */
  _bindConnection(id, conn) {
    conn.on('data', (raw) => {
      if (conn.__openmeetStale) return;
      this._handleData(id, raw);
    });
    conn.on('close', () => {
      if (conn.__openmeetStale) return;
      this._dropPeer(id, 'connection-closed');
    });
    conn.on('error', () => {
      if (conn.__openmeetStale) return;
      this._dropPeer(id, 'connection-error');
    });
  }

  /** @param {string} id @param {unknown} raw */
  _handleData(id, raw) {
    const message = raw && typeof raw === 'object' ? raw : null;
    if (!message || typeof message.t !== 'string') return;
    const state = this._ensurePeer(id, {});
    const peer = this._publicPeer(id);

    switch (message.t) {
      case 'hello': {
        state.name = sanitizeName(message.name) || state.name;
        state.avatar = isSafeAvatarDataUrl(message.avatar) ? message.avatar : state.avatar;
        state.host = state.host || Boolean(message.host) || id === this.hostId;
        this.emit('peer', this._publicPeer(id));

        if (this.isHost) {
          this._sendTo(id, {
            t: 'hello',
            name: this.identity.name,
            avatar: this.identity.avatar,
            host: true,
          });
          this._sendRoster(id);
          this._broadcast(
            {
              t: 'peer-joined',
              peer: { id, name: state.name, avatar: state.avatar, host: state.host },
            },
            id,
          );
        }
        break;
      }

      case 'roster': {
        const entries = Array.isArray(message.peers) ? message.peers.slice(0, 40) : [];
        this._pendingRoster = entries;
        for (const entry of entries) {
          if (!entry || typeof entry.id !== 'string' || entry.id === this.myId) continue;
          if (entry.id === this.hostId) continue; // already connected to the host
          const known = this._ensurePeer(entry.id, {
            name: sanitizeName(entry.name),
            avatar: isSafeAvatarDataUrl(entry.avatar) ? entry.avatar : '',
          });
          known.name = sanitizeName(entry.name) || known.name;
          known.avatar = isSafeAvatarDataUrl(entry.avatar) ? entry.avatar : known.avatar;
          // Smaller ID dials, larger ID waits — prevents duplicate calls.
          if (this.myId < entry.id && !known.dialedByUs && !known.conn) {
            known.dialedByUs = true;
            this._connectAndCall(entry.id, {
              name: known.name,
              avatar: known.avatar,
            });
          }
        }
        this.emit('roster', { peers: entries });
        break;
      }

      case 'peer-joined': {
        const entry = message.peer;
        if (!entry || typeof entry.id !== 'string' || entry.id === this.myId) break;
        const known = this._ensurePeer(entry.id, {
          name: sanitizeName(entry.name),
          avatar: isSafeAvatarDataUrl(entry.avatar) ? entry.avatar : '',
        });
        known.name = sanitizeName(entry.name) || known.name;
        known.avatar = isSafeAvatarDataUrl(entry.avatar) ? entry.avatar : known.avatar;
        if (this.myId < entry.id && !known.dialedByUs && !known.conn) {
          known.dialedByUs = true;
          this._connectAndCall(entry.id, { name: known.name, avatar: known.avatar });
        }
        this.emit('peer', this._publicPeer(entry.id));
        break;
      }

      case 'state': {
        state.mic = message.mic !== false;
        state.cam = message.cam !== false;
        state.hand = message.hand === true;
        state.filter = typeof message.filter === 'string' ? message.filter : 'none';
        state.presenting = message.presenting === true;
        state.name = sanitizeName(message.name) || state.name;
        state.avatar = isSafeAvatarDataUrl(message.avatar) ? message.avatar : state.avatar;
        this.emit('peer', this._publicPeer(id));
        break;
      }

      case 'chat': {
        const text = sanitizeChatText(message.text);
        if (!text) break;
        this.emit('chat', {
          id,
          name: state.name || peer.name || 'Guest',
          text,
          at: Number.isFinite(Number(message.at)) ? Number(message.at) : Date.now(),
          self: false,
        });
        break;
      }

      case 'react': {
        const emoji = isAllowedReaction(message.emoji) ? message.emoji : '';
        if (!emoji) break;
        this.emit('reaction', { id, name: state.name || peer.name || 'Guest', emoji });
        break;
      }

      case 'lower-hands': {
        this.emit('lower-hands', { id });
        break;
      }

      case 'bye': {
        this._dropPeer(id, 'left');
        break;
      }

      case 'end': {
        this.ended = true;
        this.emit('ended', { by: id, host: id === this.hostId });
        break;
      }

      default:
        break;
    }
  }

  /** @param {string} id */
  _sendRoster(id) {
    const peers = [];
    for (const [peerId, state] of this.peers) {
      if (peerId === id || peerId === this.myId) continue;
      peers.push({ id: peerId, name: state.name, avatar: state.avatar, host: peerId === this.hostId });
    }
    peers.push({ id: this.myId, name: this.identity.name, avatar: this.identity.avatar, host: true });
    this._sendTo(id, { t: 'roster', peers });
  }

  /**
   * @param {string} id
   * @returns {PeerState}
   */
  _ensurePeer(id, info = {}) {
    let state = this.peers.get(id);
    if (!state) {
      state = {
        id,
        name: sanitizeName(info.name) || (id === this.hostId ? 'Host' : 'Guest'),
        avatar: isSafeAvatarDataUrl(info.avatar) ? info.avatar : '',
        host: Boolean(info.host) || id === this.hostId,
        conn: null,
        call: null,
        stream: null,
        mic: true,
        cam: true,
        hand: false,
        filter: 'none',
        presenting: false,
        dialedByUs: false,
        joinedAt: Date.now(),
      };
      this.peers.set(id, state);
    } else {
      if (info.name) state.name = sanitizeName(info.name) || state.name;
      if (info.avatar && isSafeAvatarDataUrl(info.avatar)) state.avatar = info.avatar;
      if (info.host) state.host = true;
    }
    return state;
  }

  /** @param {string} id */
  _publicPeer(id) {
    const state = this.peers.get(id);
    if (!state) {
      return {
        id,
        name: 'Guest',
        avatar: '',
        host: false,
        stream: null,
        mic: true,
        cam: true,
        hand: false,
        filter: 'none',
        presenting: false,
      };
    }
    return {
      id: state.id,
      name: state.name,
      avatar: state.avatar,
      host: state.host,
      stream: state.stream,
      mic: state.mic,
      cam: state.cam,
      hand: state.hand,
      filter: state.filter,
      presenting: state.presenting,
    };
  }

  /** Snapshot of everyone we actually have a live channel with. */
  getPeers() {
    return Array.from(this.peers.keys())
      .filter((id) => {
        if (id === this.myId) return false;
        const state = this.peers.get(id);
        return Boolean(state?.conn?.open || state?.call?.open);
      })
      .map((id) => this._publicPeer(id));
  }

  /**
   * @param {string} id
   * @param {Record<string, unknown>} message
   */
  _sendTo(id, message) {
    const state = this.peers.get(id);
    if (!state?.conn?.open) return false;
    try {
      state.conn.send(message);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * @param {Record<string, unknown>} message
   * @param {string} [exceptId]
   */
  _broadcast(message, exceptId = '') {
    for (const id of this.peers.keys()) {
      if (id === exceptId) continue;
      this._sendTo(id, message);
    }
  }

  /** Broadcast our media/hand/filter state. @param {Record<string, unknown>} [extra] */
  sendState(extra = {}) {
    window.clearTimeout(this._stateTimer);
    this._stateTimer = window.setTimeout(() => {
      this._broadcast({
        t: 'state',
        name: this.identity.name,
        avatar: this.identity.avatar,
        mic: this.media.micLive,
        cam: this.media.camLive,
        hand: this.handRaised === true,
        filter: typeof this.currentFilter === 'string' ? this.currentFilter : 'none',
        presenting: this.media.isPresenting,
        ...extra,
      });
    }, 40);
  }

  /** @param {string} id */
  _sendState(id) {
    this._sendTo(id, {
      t: 'state',
      name: this.identity.name,
      avatar: this.identity.avatar,
      mic: this.media.micLive,
      cam: this.media.camLive,
      hand: Boolean(this.handRaised),
      filter: this.currentFilter || 'none',
      presenting: this.media.isPresenting,
    });
  }

  /** @param {string} text @returns {boolean} */
  sendChat(text) {
    const clean = sanitizeChatText(text);
    if (!clean) return false;
    return this._broadcast({ t: 'chat', text: clean, at: Date.now() });
  }

  /** @param {string} emoji @returns {boolean} */
  sendReaction(emoji) {
    if (!isAllowedReaction(emoji)) return false;
    return this._broadcast({ t: 'react', emoji, at: Date.now() });
  }

  lowerAllHands() {
    this.handRaised = false;
    this.clearHands();
    this._broadcast({ t: 'lower-hands' });
  }

  /** Drop every raised hand in the local mirror (used when the host clears them). */
  clearHands() {
    this.handRaised = false;
    for (const [id, state] of this.peers) {
      if (!state.hand) continue;
      state.hand = false;
      this.emit('peer', this._publicPeer(id));
    }
  }

  /** @param {{name: string, avatar: string}} identity */
  rename(identity) {
    this.identity = {
      name: sanitizeName(identity?.name) || this.identity.name,
      avatar: isSafeAvatarDataUrl(identity?.avatar) ? identity.avatar : '',
    };
    this._broadcast({
      t: 'state',
      name: this.identity.name,
      avatar: this.identity.avatar,
      mic: this.media.micLive,
      cam: this.media.camLive,
      hand: Boolean(this.handRaised),
      filter: this.currentFilter || 'none',
      presenting: this.media.isPresenting,
    });
  }

  /** Swap the outgoing video track on every media call. @param {MediaStreamTrack | null} track */
  replaceOutgoingVideo(track) {
    this.replaceOutgoingTrack(track, 'video');
  }

  /**
   * Swap an outgoing audio or video track on every media call.
   * Passing a null track with an explicit kind stops sending that kind.
   * @param {MediaStreamTrack | null} track
   * @param {'audio' | 'video' | ''} [kind]
   */
  replaceOutgoingTrack(track, kind = '') {
    const targetKind = track?.kind || kind;
    if (!targetKind) return;
    for (const state of this.peers.values()) {
      const connection = state.call?.peerConnection;
      if (!connection) continue;
      const sender = connection.getSenders().find((item) => item.track?.kind === targetKind);
      if (sender) {
        sender.replaceTrack(track || null).catch(() => {
          this.emit('status', { message: 'A device switch did not apply to every participant.' });
        });
      }
    }
  }

  /**
   * Rebuild any call that is missing a track we now have.
   *
   * PeerJS does not renegotiate after `addTrack`, so a call answered while the
   * microphone was still being granted would stay silent in that direction for
   * the rest of the meeting. Re-calling creates a fresh offer that includes
   * everything we currently send. Called after media arrives and after a device
   * switch, never on a timer.
   * @returns {number} how many calls were rebuilt
   */
  syncOutgoing() {
    if (this.destroyed) return 0;
    const outbound = this.media.getOutboundStream();
    const hasAudio = Boolean(this.media.audioTrack);
    const hasVideo = Boolean(outbound?.getVideoTracks().length);
    if (!hasAudio && !hasVideo) return 0;

    let repairs = 0;
    for (const [id, state] of Array.from(this.peers.entries())) {
      const connection = state.call?.peerConnection;
      if (!connection || id === this.myId) continue;
      const senderKinds = connection
        .getSenders()
        .map((sender) => sender.track?.kind)
        .filter(Boolean);
      const missing = missingOutgoingKinds({ hasAudio, hasVideo, senderKinds });
      if (missing.length === 0) continue;
      this._repairCall(id, state, missing);
      repairs += 1;
    }
    return repairs;
  }

  /** @param {string} id @param {any} state @param {string[]} missing */
  _repairCall(id, state, missing) {
    const previous = state.call;
    state.call = null;
    state.stream = null;
    try {
      previous?.close();
    } catch {
      /* already gone */
    }
    this.emit('status', { message: 'Fixing a one-way audio or video connection…' });
    this.emit('peer', this._publicPeer(id));
    if (!this._callPeer(id)) {
      // If the repair call cannot be placed the participant keeps the old
      // (silent) path rather than disappearing, so say something useful.
      this.emit('status', { message: `Could not restore ${missing.join(' and ')} for one participant.` });
    }
  }

  /** Apply the sender's filter CSS on a remote video element (visual parity). */
  static filterCss(id) {
    return filterCss(id);
  }

  /** @param {string} id @param {string} reason */
  _dropPeer(id, reason) {
    const state = this.peers.get(id);
    if (!state) return;
    if (reason === 'call-closed') {
      state.stream = null;
      state.call = null;
      this.emit('peer', this._publicPeer(id));
      return;
    }
    this.peers.delete(id);
    if (this._hostConn === state.conn) this._hostConn = null;
    try {
      state.conn?.close();
    } catch {
      /* already closed */
    }
    try {
      state.call?.close();
    } catch {
      /* already closed */
    }
    // A guest that lost its host comes back on its own when the host returns.
    // Scheduled before listeners run so they can tell "reconnecting" from "gone".
    if (!this.isHost && id === this.hostId) this._scheduleRedial();
    this.emit('left', { id, name: state.name, reason, host: state.host });
  }

  /** Say goodbye and tear everything down. */
  destroy(reason = 'leave') {
    if (this.destroyed) return;
    this.destroyed = true;
    window.clearTimeout(this._hostTimer);
    window.clearTimeout(this._reconnectTimer);
    window.clearTimeout(this._stateTimer);
    window.clearTimeout(this._redialTimer);

    if (reason === 'host-end') {
      this._broadcast({ t: 'end' });
    } else {
      this._broadcast({ t: 'bye' });
    }

    for (const state of this.peers.values()) {
      try {
        state.conn?.close();
      } catch {
        /* noop */
      }
      try {
        state.call?.close();
      } catch {
        /* noop */
      }
    }
    this.peers.clear();

    try {
      this.peer?.destroy();
    } catch {
      /* noop */
    }
    this.peer = null;
  }
}

/**
 * @typedef {{
 *   id: string, name: string, avatar: string, host: boolean,
 *   conn: any, call: any, stream: MediaStream | null,
 *   mic: boolean, cam: boolean, hand: boolean, filter: string,
 *   presenting: boolean, dialedByUs: boolean, joinedAt: number,
 * }} PeerState
 */

/** @param {any} error */
export function describePeerError(error) {
  switch (error?.type) {
    case 'peer-unavailable':
      return 'No meeting is open with that code. Ask the host to start it first.';
    case 'unavailable-id':
      return 'That meeting code is already in use. Start a new meeting instead.';
    case 'browser-incompatible':
      return 'This browser does not support the WebRTC features OpenMeet needs.';
    case 'invalid-id':
      return 'That meeting code is not a valid peer identifier.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed':
      return 'Could not reach the signaling service. Check your connection and try again.';
    case 'webrtc':
      return 'The browser could not establish a direct media connection.';
    default:
      return error?.message || 'The meeting could not connect.';
  }
}

/** @param {any} error */
function fatalPeerError(error) {
  return ['unavailable-id', 'invalid-id', 'browser-incompatible', 'network', 'server-error'].includes(
    error?.type,
  );
}
