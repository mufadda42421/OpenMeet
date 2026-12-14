import { filterCss, initialsFor } from './core.js';
import { paintAvatar } from './avatar.js';
import { el, iconSvg, setHidden } from './ui.js';

/**
 * Owns the participant tiles: creation, stream attachment, mic/hand badges,
 * pinning, fullscreen and the speaking highlight.
 */
export class TileManager {
  /**
   * @param {{
   *   grid: HTMLElement,
   *   onPlaybackBlocked?: () => void,
   * }} options
   */
  constructor({ grid, onPlaybackBlocked }) {
    this.grid = grid;
    this.onPlaybackBlocked = onPlaybackBlocked || (() => {});
    /** @type {Map<string, TileRecord>} */
    this.tiles = new Map();
    this.pinnedId = '';
    this.mirror = true;
    this.monitor = new SpeakingMonitor((id, speaking) => this.setSpeaking(id, speaking));
  }

  get size() {
    return this.tiles.size;
  }

  resumeAudio() {
    this.monitor.resume();
  }

  /** @param {{name: string, avatar: string, stream: MediaStream | null, mic: boolean, cam: boolean, filter: string, presenting: boolean}} state */
  ensureSelf(state) {
    let record = this.tiles.get('self');
    if (!record) {
      record = this._createTile('self', { self: true });
      this.tiles.set('self', record);
      this.grid.prepend(record.node);
    }
    this.updateSelf(state);
    this._syncCount();
    return record;
  }

  /** @param {Partial<TileRecord['state']> & {stream?: MediaStream | null}} state */
  updateSelf(state) {
    const record = this.tiles.get('self');
    if (!record) return;
    Object.assign(record.state, state);
    this._paint(record);
    if (state.stream !== undefined) this._attach(record, state.stream);
  }

  /** @param {PeerView} peer */
  upsertPeer(peer) {
    let record = this.tiles.get(peer.id);
    if (!record) {
      record = this._createTile(peer.id, { self: false });
      this.tiles.set(peer.id, record);
      this.grid.append(record.node);
    }
    record.state = {
      ...record.state,
      name: peer.name,
      avatar: peer.avatar,
      mic: peer.mic !== false,
      cam: peer.cam !== false,
      hand: peer.hand === true,
      filter: peer.filter || 'none',
      presenting: peer.presenting === true,
      host: peer.host === true,
    };
    if (peer.stream !== undefined && peer.stream !== record.state.stream) {
      record.state.stream = peer.stream || null;
      this._attach(record, peer.stream || null);
    }
    this._paint(record);
    this._syncCount();
    return record;
  }

  /** @param {string} id @param {MediaStream} stream */
  setStream(id, stream) {
    const record = this.tiles.get(id);
    if (!record) return;
    record.state.stream = stream;
    this._attach(record, stream);
    this._paint(record);
  }

  /** @param {string} id */
  removePeer(id) {
    const record = this.tiles.get(id);
    if (!record) return;
    this.monitor.remove(id);
    record.node.remove();
    this.tiles.delete(id);
    if (this.pinnedId === id) {
      this.pinnedId = '';
      this.grid.classList.remove('is-pinning');
    }
    this._syncCount();
  }

  /** @param {string} id @param {boolean} speaking */
  setSpeaking(id, speaking) {
    const record = this.tiles.get(id);
    if (!record) return;
    record.node.classList.toggle('is-speaking', speaking);
  }

  /**
   * @param {string} id
   * @param {{self: boolean}} options
   * @returns {TileRecord}
   */
  _createTile(id, { self }) {
    const video = /** @type {HTMLVideoElement} */ (
      el('video', { class: 'tile__video', autoplay: '', playsinline: '' })
    );
    // Older iOS Safari only honours the prefixed attribute; without it remote
    // video opens in the full-screen player instead of inside the tile.
    video.setAttribute('webkit-playsinline', '');
    video.muted = self;
    video.playsInline = true;

    const avatar = el('span', { class: 'avatar avatar--lg' });
    const placeholderName = el('span', { class: 'tile__placeholder-name' });
    const placeholder = el('div', { class: 'tile__placeholder' }, [avatar, placeholderName]);

    const nameEl = el('span', { class: 'tile__name' });
    const tagEl = el('span', { class: 'tile__tag' });
    tagEl.hidden = true;

    const micEl = el('span', { class: 'tile__mic' }, [iconSvg('i-mic-off')]);
    micEl.hidden = true;

    const pinButton = el(
      'button',
      { class: 'icon-btn', type: 'button', 'aria-label': 'Pin this participant' },
      [iconSvg('i-pin')],
    );
    const fullButton = el(
      'button',
      { class: 'icon-btn', type: 'button', 'aria-label': 'Fullscreen this video' },
      [iconSvg('i-expand')],
    );
    const actions = el('div', { class: 'tile__actions' }, [pinButton, fullButton]);

    const handEl = el('span', { class: 'tile__hand', 'aria-label': 'Hand raised' }, [
      document.createTextNode('✋'),
    ]);
    handEl.hidden = true;

    const bar = el('div', { class: 'tile__bar' }, [
      nameEl,
      tagEl,
      el('span', { class: 'tile__icons' }, [micEl]),
    ]);

    const node = el('article', { class: `tile${self ? ' tile--self' : ''}`, role: 'listitem' }, [
      video,
      placeholder,
      actions,
      handEl,
      bar,
    ]);

    pinButton.addEventListener('click', () => this._togglePin(id));
    fullButton.addEventListener('click', () => {
      const target = /** @type {HTMLElement} */ (node);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      else target.requestFullscreen?.().catch(() => {});
    });

    video.addEventListener('dblclick', () => {
      if (!document.fullscreenElement) node.requestFullscreen?.().catch(() => {});
    });

    return {
      id,
      node,
      video,
      avatar,
      placeholder,
      placeholderName,
      nameEl,
      tagEl,
      micEl,
      handEl,
      self,
      state: {
        name: '',
        avatar: '',
        stream: null,
        mic: true,
        cam: true,
        hand: false,
        filter: 'none',
        presenting: false,
        host: false,
      },
    };
  }

  /** @param {TileRecord} record */
  _paint(record) {
    const { state } = record;
    const self = record.self;
    paintAvatar(record.avatar, { name: state.name, avatar: state.avatar }, initialsFor);
    record.nameEl.textContent = self ? `${state.name || 'You'} (You)` : state.name || 'Guest';
    record.placeholderName.textContent = state.name || (self ? 'You' : 'Guest');

    record.video.style.filter = filterCss(state.filter);
    const wantVideo = Boolean(state.stream) && (state.cam || state.presenting);
    record.video.classList.toggle('is-on', wantVideo);
    record.video.classList.toggle('is-screen', state.presenting === true && !self);
    record.placeholder.hidden = wantVideo;

    record.micEl.hidden = state.mic !== false;
    record.handEl.hidden = state.hand !== true;

    if (state.host) {
      record.tagEl.hidden = false;
      record.tagEl.textContent = 'Host';
    } else if (state.presenting) {
      record.tagEl.hidden = false;
      record.tagEl.textContent = 'Presenting';
    } else {
      record.tagEl.hidden = true;
      record.tagEl.textContent = '';
    }

    if (self) {
      record.video.style.transform = state.presenting
        ? 'none'
        : this.mirror === false
          ? 'none'
          : 'scaleX(-1)';
    }
  }

  /** @param {string} id */
  playbackReport() {
    let total = 0;
    let playing = 0;
    for (const record of this.tiles.values()) {
      // The self-view is muted by design, so it can never be the reason someone
      // cannot hear the room.
      if (record.self) continue;
      if (!record.video.srcObject) continue;
      total += 1;
      if (!record.video.paused && !record.video.ended) playing += 1;
    }
    return { total, playing, blocked: total > 0 && playing < total };
  }

  /**
   * Retry playback on every tile. Mobile browsers refuse unmuted autoplay until
   * the page has seen a real tap, and every *new* participant can be blocked
   * again, so the room calls this on a tap and whenever a stream stalls.
   * @returns {Promise<boolean>} true when nothing is left blocked
   */
  async resumePlayback() {
    let allPlaying = true;
    for (const record of this.tiles.values()) {
      if (!record.video.srcObject) continue;
      try {
        await record.video.play();
      } catch {
        allPlaying = false;
      }
    }
    this.monitor.resume();
    return allPlaying;
  }

  /** @param {boolean} mirror */
  setMirror(mirror) {
    this.mirror = mirror !== false;
    const self = this.tiles.get('self');
    if (self) this._paint(self);
  }

  /** @param {TileRecord} record @param {MediaStream | null} stream */
  _attach(record, stream) {
    if (!stream) {
      record.video.srcObject = null;
      this.monitor.remove(record.id);
      this._paint(record);
      return;
    }
    if (record.video.srcObject !== stream) {
      record.video.srcObject = stream;
      // An unmuted remote stream is blocked until the page has a real gesture
      // (Safari, and Chrome on Android with autoplay policies). Tell the room so
      // it can offer a tap-to-hear control — every time, not just the first peer.
      record.video.play().catch(() => {
        if (!record.self) this.onPlaybackBlocked();
      });
    }
    this.monitor.add(record.id, stream);
    this._paint(record);
  }

  /** @param {string} id */
  _togglePin(id) {
    const record = this.tiles.get(id);
    if (!record) return;
    const previousId = this.pinnedId;
    if (previousId && previousId !== id) {
      const previous = this.tiles.get(previousId);
      previous?.node.classList.remove('is-pinned');
      previous?.node.querySelector('button')?.setAttribute('aria-label', 'Pin this participant');
    }
    const pinned = previousId !== id;
    record.node.classList.toggle('is-pinned', pinned);
    this.pinnedId = pinned ? id : '';
    record.node
      .querySelector('button')
      ?.setAttribute('aria-label', pinned ? 'Unpin this participant' : 'Pin this participant');
    this.grid.classList.toggle('is-pinning', Boolean(this.pinnedId));
  }

  _syncCount() {
    const count = this.tiles.size;
    this.grid.dataset.count = String(count > 12 ? 'more' : Math.max(1, count));
  }

  clear() {
    for (const record of this.tiles.values()) {
      this.monitor.remove(record.id);
      record.node.remove();
    }
    this.tiles.clear();
    this.pinnedId = '';
    this.grid.classList.remove('is-pinning');
    this.grid.dataset.count = '1';
  }

  destroy() {
    this.clear();
    this.monitor.destroy();
  }
}

/**
 * Audio-level based speaking indicator. Cheap enough for a small mesh:
 * one analyser per stream, polled a few times per second.
 */
class SpeakingMonitor {
  constructor(onChange) {
    this.onChange = onChange;
    this.context = null;
    /** @type {Map<string, {analyser: AnalyserNode, source: MediaStreamAudioSourceNode, buffer: Uint8Array, speaking: boolean}>} */
    this.entries = new Map();
    this.timer = 0;
    this.enabled = true;
  }

  ensureContext() {
    if (this.context) return this.context;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      this.enabled = false;
      return null;
    }
    try {
      this.context = new Ctor();
    } catch {
      this.enabled = false;
      return null;
    }
    return this.context;
  }

  resume() {
    const context = this.ensureContext();
    if (context?.state === 'suspended') context.resume().catch(() => {});
  }

  /** @param {string} id @param {MediaStream} stream */
  add(id, stream) {
    if (!this.enabled) return;
    this.remove(id);
    if (!stream.getAudioTracks().length) return;
    const context = this.ensureContext();
    if (!context) return;

    try {
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      this.entries.set(id, {
        source,
        analyser,
        buffer: new Uint8Array(analyser.frequencyBinCount),
        speaking: false,
      });
      this._startTimer();
    } catch {
      /* stream may already be closing */
    }
  }

  /** @param {string} id */
  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    try {
      entry.source.disconnect();
      entry.analyser.disconnect();
    } catch {
      /* noop */
    }
    this.entries.delete(id);
    if (entry.speaking) this.onChange(id, false);
  }

  _startTimer() {
    if (this.timer) return;
    this.timer = window.setInterval(() => this._poll(), 320);
  }

  _poll() {
    if (!this.enabled || document.hidden) return;
    for (const [id, entry] of this.entries) {
      entry.analyser.getByteFrequencyData(entry.buffer);
      let total = 0;
      for (const value of entry.buffer) total += value;
      const average = total / entry.buffer.length;
      const speaking = average > 17;
      if (speaking !== entry.speaking) {
        entry.speaking = speaking;
        this.onChange(id, speaking);
      }
    }
  }

  destroy() {
    window.clearInterval(this.timer);
    this.timer = 0;
    for (const id of Array.from(this.entries.keys())) this.remove(id);
    this.context?.close?.().catch(() => {});
    this.context = null;
  }
}

/**
 * @typedef {{
 *   id: string,
 *   node: HTMLElement,
 *   video: HTMLVideoElement,
 *   avatar: HTMLElement,
 *   placeholder: HTMLElement,
 *   placeholderName: HTMLElement,
 *   nameEl: HTMLElement,
 *   tagEl: HTMLElement,
 *   micEl: HTMLElement,
 *   handEl: HTMLElement,
 *   self: boolean,
 *   state: {
 *     name: string, avatar: string, stream: MediaStream | null, mic: boolean,
 *     cam: boolean, hand: boolean, filter: string, presenting: boolean, host: boolean,
 *   },
 * }} TileRecord
 */

/**
 * @typedef {{
 *   id: string, name: string, avatar: string, host: boolean,
 *   stream?: MediaStream | null, mic?: boolean, cam?: boolean,
 *   hand?: boolean, filter?: string, presenting?: boolean,
 * }} PeerView
 */
