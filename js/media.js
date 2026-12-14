import { CONFIG } from './config.js';

/**
 * Wraps getUserMedia, device switching and screen sharing.
 *
 * A note on toggles: mic and camera are turned off with `track.enabled = false`
 * rather than stopping tracks. That keeps the peer connections established and
 * makes toggling instant. Screen sharing swaps the outgoing video track instead,
 * and restores the camera track when the share ends.
 */
export class MediaController {
  /** @param {{permissionTimeoutMs?: number}} [options] */
  constructor({ permissionTimeoutMs } = {}) {
    /**
     * How long to wait for the browser permission prompt. `undefined` uses the
     * deployment default; `0` waits forever (only useful in tests).
     */
    this.permissionTimeoutMs = permissionTimeoutMs;
    /** @type {MediaStream | null} */
    this.localStream = null;
    /** @type {MediaStream | null} */
    this.screenStream = null;
    this.micEnabled = true;
    this.camEnabled = true;
    this.micId = '';
    this.camId = '';
    /** @type {MediaDeviceInfo[]} */
    this.devices = [];
    /** @type {((detail: {kind: string}) => void) | null} */
    this.onDevicesChanged = null;
    /** @type {((detail: {track: MediaStreamTrack | null, isScreen: boolean}) => void) | null} */
    this.onOutboundVideoChanged = null;
    /** @type {((detail: {track: MediaStreamTrack | null}) => void) | null} */
    this.onOutboundAudioChanged = null;
    this._screenOutbound = null;
    this._deviceListenerBound = false;
  }

  get hasAudio() {
    return Boolean(this.localStream?.getAudioTracks().length);
  }

  get hasVideo() {
    return Boolean(this.localStream?.getVideoTracks().length);
  }

  /** Audio is actually flowing: a mic track exists and is not muted. */
  get micLive() {
    return this.micEnabled && this.hasAudio;
  }

  /** Video is actually flowing: a camera track exists and is switched on. */
  get camLive() {
    return this.camEnabled && this.hasVideo;
  }

  get cameraTrack() {
    return this.localStream?.getVideoTracks()[0] ?? null;
  }

  get audioTrack() {
    return this.localStream?.getAudioTracks()[0] ?? null;
  }

  get isPresenting() {
    return Boolean(this.screenStream);
  }

  /** The stream new peer calls should start with. */
  getOutboundStream() {
    if (!this.localStream) return null;
    if (!this.screenStream) return this.localStream;
    if (this._screenOutbound) return this._screenOutbound;
    const outbound = new MediaStream();
    for (const track of this.localStream.getAudioTracks()) outbound.addTrack(track);
    for (const track of this.screenStream.getVideoTracks()) outbound.addTrack(track);
    this._screenOutbound = outbound;
    return outbound;
  }

  /**
   * Acquire camera/mic. Degrades gracefully: if the camera is unavailable we
   * still try for audio, and vice versa.
   * @param {{micId?: string, camId?: string}} [prefs]
   * @returns {Promise<{ok: boolean, error: string, warning: string}>}
   */
  /**
   * Prompt for media, but never wait forever: some browsers swallow the
   * permission prompt entirely, which would leave the caller pending.
   * @param {MediaStreamConstraints} constraints
   * @returns {Promise<MediaStream>}
   */
  _gum(constraints) {
    return this._awaitPermission(navigator.mediaDevices.getUserMedia(constraints));
  }

  /**
   * Race a media request against the permission timeout. A late grant is stopped
   * so it cannot leave the camera or screen capture active behind the UI.
   * @param {Promise<MediaStream>} request
   * @returns {Promise<MediaStream>}
   */
  _awaitPermission(request) {
    const timeoutMs = this.permissionTimeoutMs ?? CONFIG.media.permissionTimeoutMs;
    if (!timeoutMs) return request;

    let timer = 0;
    const timeout = new Promise((_, reject) => {
      timer = window.setTimeout(() => {
        const error = new Error('Waiting for permission timed out.');
        error.name = 'TimeoutError';
        reject(error);
      }, timeoutMs);
    });

    return Promise.race([request, timeout]).catch((error) => {
      if (error?.name === 'TimeoutError') {
        // A late grant would otherwise leak an unused camera or screen capture.
        request.then((stream) => stream.getTracks().forEach((track) => track.stop())).catch(() => {});
      }
      throw error;
    }).finally(() => window.clearTimeout(timer));
  }

  /**
   * Whether this page is allowed to ask for media at all. Phones opened over
   * plain http:// on a LAN are not: the browser refuses before any prompt.
   * @returns {boolean}
   */
  static isSecureOrigin() {
    if (typeof window === 'undefined') return false;
    // `isSecureContext` is true for https, localhost and 127.0.0.1.
    return window.isSecureContext === true;
  }

  /**
   * What the browser can say before we ask, for the prompt/blocked copy.
   * @returns {{secure: boolean, hasGetUserMedia: boolean}}
   */
  static capability() {
    return {
      secure: MediaController.isSecureOrigin(),
      hasGetUserMedia:
        typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function',
    };
  }

  /**
   * Ask the Permissions API where we stand, when it knows. Chrome and Android
   * answer for camera/microphone; Safari usually does not.
   * @returns {Promise<'granted' | 'denied' | 'prompt' | 'unknown'>}
   */
  async queryPermission() {
    const query = navigator.permissions?.query;
    if (typeof query !== 'function') return 'unknown';
    const states = [];
    for (const name of ['camera', 'microphone']) {
      try {
        const status = await query.call(navigator.permissions, { name });
        states.push(status?.state || 'unknown');
      } catch {
        states.push('unknown');
      }
    }
    if (states.includes('denied')) return 'denied';
    if (states.every((state) => state === 'granted')) return 'granted';
    if (states.includes('prompt')) return 'prompt';
    return 'unknown';
  }

  async init(prefs = {}) {
    this.micId = prefs.micId || '';
    this.camId = prefs.camId || '';
    await this.refreshDevices();
    this._bindDeviceListener();

    if (!navigator.mediaDevices?.getUserMedia) {
      return {
        ok: false,
        code: 'unsupported',
        error: 'This browser cannot access camera or microphone. Use a current Chrome, Edge, Firefox or Safari.',
        warning: '',
      };
    }

    if (!MediaController.isSecureOrigin()) {
      return {
        ok: false,
        code: 'insecure',
        error:
          'Camera and microphone need an https:// address (or localhost). On plain http:// the browser refuses before asking.',
        warning: '',
      };
    }

    const audioConstraints = {
      ...CONFIG.media.audio,
      ...(this.micId ? { deviceId: { exact: this.micId } } : {}),
    };
    const videoConstraints = {
      ...CONFIG.media.video,
      ...(this.camId ? { deviceId: { exact: this.camId } } : {}),
    };

    let warning = '';
    try {
      this.localStream = await this._gum({
        audio: audioConstraints,
        video: videoConstraints,
      });
    } catch (error) {
      const kind = error?.name || '';
      if (kind === 'TimeoutError') {
        return {
          ok: false,
          code: 'timeout',
          error: 'Camera and microphone did not respond. Check the permission prompt in your browser, then reload.',
          warning: '',
        };
      }
      if (kind === 'NotFoundError' || kind === 'OverconstrainedError' || kind === 'DevicesNotFoundError') {
        warning = 'One of the selected devices was not found. Trying the defaults.';
        try {
          this.localStream = await this._gum({
            audio: CONFIG.media.audio,
            video: CONFIG.media.video,
          });
        } catch {
          this.localStream = null;
        }
      } else if (kind === 'NotAllowedError' || kind === 'SecurityError') {
        return {
          ok: false,
          code: 'blocked',
          error:
            'Camera and microphone access was blocked. Allow permissions in your browser, then reload.',
          warning: '',
        };
      } else {
        // Camera unavailable but mic might work — fall back to audio only.
        try {
          this.localStream = await this._gum({ audio: audioConstraints });
          warning = 'Camera is unavailable. You can still join with audio.';
        } catch {
          this.localStream = null;
          return {
            ok: false,
            code: 'unavailable',
            error: friendlyError(error),
            warning: '',
          };
        }
      }
    }

    this.micEnabled = Boolean(this.audioTrack?.enabled);
    this.camEnabled = Boolean(this.cameraTrack?.enabled);
    await this.refreshDevices();
    return { ok: Boolean(this.localStream), code: this.localStream ? 'ok' : 'unavailable', error: '', warning };
  }

  /** Re-enumerate and remember devices. */
  async refreshDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.devices = devices.filter((device) => device.kind === 'audioinput' || device.kind === 'videoinput');
    } catch {
      this.devices = [];
    }
    return this.devices;
  }

  _bindDeviceListener() {
    if (this._deviceListenerBound || !navigator.mediaDevices?.addEventListener) return;
    this._deviceListenerBound = true;
    navigator.mediaDevices.addEventListener('devicechange', async () => {
      await this.refreshDevices();
      this.onDevicesChanged?.({ kind: 'devicechange' });
    });
  }

  /** @param {string} deviceId */
  async switchMic(deviceId) {
    this.micId = deviceId || '';
    return this._switchDevice('audio', this.micId);
  }

  /** @param {string} deviceId */
  async switchCam(deviceId) {
    this.camId = deviceId || '';
    return this._switchDevice('video', this.camId);
  }

  /**
   * @param {'audio' | 'video'} kind
   * @param {string} deviceId
   * @returns {Promise<{ok: boolean, error: string}>}
   */
  async _switchDevice(kind, deviceId) {
    if (!navigator.mediaDevices?.getUserMedia) return { ok: false, error: 'Device switching is unavailable.' };
    const constraints =
      kind === 'audio'
        ? { audio: { ...CONFIG.media.audio, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } }
        : { video: { ...CONFIG.media.video, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } };

    try {
      const replacement = await this._gum(constraints);
      const track = kind === 'audio' ? replacement.getAudioTracks()[0] : replacement.getVideoTracks()[0];
      if (!track) return { ok: false, error: 'That device did not provide a track.' };

      const old = kind === 'audio' ? this.audioTrack : this.cameraTrack;
      if (old) {
        old.stop();
        this.localStream?.removeTrack(old);
      }
      this.localStream = this.localStream || new MediaStream();
      this.localStream.addTrack(track);
      track.enabled = kind === 'audio' ? this.micEnabled : this.camEnabled;

      if (kind === 'video' && !this.isPresenting) {
        this.onOutboundVideoChanged?.({ track, isScreen: false });
      }
      if (kind === 'audio') {
        this.onOutboundAudioChanged?.({ track });
      }
      await this.refreshDevices();
      return { ok: true, error: '' };
    } catch (error) {
      await this.refreshDevices();
      return { ok: false, error: friendlyError(error) };
    }
  }

  /** @returns {boolean} the new mic state */
  toggleMic() {
    this.micEnabled = !this.micEnabled;
    const track = this.audioTrack;
    if (track) track.enabled = this.micEnabled;
    return this.micEnabled;
  }

  /** @returns {boolean} the new camera state */
  toggleCam() {
    this.camEnabled = !this.camEnabled;
    const track = this.cameraTrack;
    if (track) track.enabled = this.camEnabled;
    return this.camEnabled;
  }

  /**
   * Start sharing a screen/window/tab.
   * @returns {Promise<{ok: boolean, error: string}>}
   */
  async startScreenShare() {
    if (this.isPresenting) return { ok: true, error: '' };
    if (!navigator.mediaDevices?.getDisplayMedia) {
      return { ok: false, error: 'Screen sharing is not supported in this browser.' };
    }
    try {
      this.screenStream = await this._awaitPermission(
        navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 30, max: 30 } },
          audio: false,
        }),
      );
    } catch (error) {
      return { ok: false, error: friendlyScreenError(error) };
    }

    const track = this.screenStream.getVideoTracks()[0];
    if (!track) {
      this.screenStream = null;
      return { ok: false, error: 'Screen sharing ended before it started.' };
    }

    track.addEventListener('ended', () => this.stopScreenShare(), { once: true });
    this._screenOutbound = null;
    this.onOutboundVideoChanged?.({ track, isScreen: true });
    return { ok: true, error: '' };
  }

  /** Stop sharing and restore the camera track. */
  stopScreenShare() {
    if (!this.screenStream) return;
    for (const track of this.screenStream.getTracks()) track.stop();
    this.screenStream = null;
    this._screenOutbound = null;
    this.onOutboundVideoChanged?.({ track: this.cameraTrack, isScreen: false });
  }

  /** Tear everything down on leave. */
  destroy() {
    this.stopScreenShare();
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) track.stop();
    }
    this.localStream = null;
    this.camEnabled = false;
    this.micEnabled = false;
  }
}

/**
 * Turn common getUserMedia failures into something a human can act on.
 * @param {unknown} error
 */
export function friendlyError(error) {
  const name = /** @type {{name?: string}} */ (error)?.name || '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permission was blocked. Allow camera and microphone access, then try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera or microphone was found. Connect one and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your camera or microphone is busy in another app. Close it and try again.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'The selected device cannot provide the requested quality. Pick another device.';
    case 'AbortError':
      return 'The device could not be started. Try again.';
    case 'TimeoutError':
      return 'Camera and microphone did not respond. Check the permission prompt, then try again.';
    default:
      return 'Could not start the camera or microphone. Check permissions and try again.';
  }
}

/**
 * Screen sharing has its own failure vocabulary: a blocked share is not a
 * blocked camera, and the fix is different.
 * @param {unknown} error
 */
export function friendlyScreenError(error) {
  const name = /** @type {{name?: string}} */ (error)?.name || '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Screen sharing was blocked. Allow it in your browser, then try again.';
    case 'NotFoundError':
      return 'Nothing was available to share. Pick a window, tab or screen.';
    case 'NotReadableError':
      return 'Another app is already capturing your screen. Close it and try again.';
    case 'AbortError':
    case 'TimeoutError':
      return 'Screen sharing was cancelled. Try again when you are ready.';
    default:
      return 'Could not start screen sharing. Try again.';
  }
}
