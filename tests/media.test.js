import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { MediaController, friendlyError, friendlyScreenError } from '../js/media.js';

/**
 * The lobby waits on the browser's permission prompt. Chrome and Safari will
 * sometimes leave that promise pending forever (a dismissed or suppressed
 * prompt), which used to leave OpenMeet with a permanently inert lobby. These
 * tests pin the give-up behaviour and the derived mic/camera state.
 */

const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const realMediaStream = Object.getOwnPropertyDescriptor(globalThis, 'MediaStream');

/** A MediaStream stand-in with just enough surface for the controller. */
class FakeMediaStream {
  constructor(tracks = []) {
    this._tracks = [...tracks];
  }

  getTracks() {
    return [...this._tracks];
  }

  getAudioTracks() {
    return this._tracks.filter((t) => t.kind === 'audio');
  }

  getVideoTracks() {
    return this._tracks.filter((t) => t.kind === 'video');
  }

  addTrack(track) {
    if (!this._tracks.includes(track)) this._tracks.push(track);
  }

  removeTrack(track) {
    this._tracks = this._tracks.filter((t) => t !== track);
  }
}

function stubGlobals() {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { mediaDevices: { getUserMedia: () => new Promise(() => {}) } },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: { setTimeout, clearTimeout },
  });
  Object.defineProperty(globalThis, 'MediaStream', {
    configurable: true,
    writable: true,
    value: FakeMediaStream,
  });
}

/** A resolvable promise plus the resolver, so a test can settle it later. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** @param {Array<object>} tracks */
function fakeStream(tracks) {
  return new FakeMediaStream(tracks);
}

function fakeTrack(kind) {
  const listeners = new Map();
  return {
    kind,
    enabled: true,
    stopped: false,
    stop() {
      this.stopped = true;
    },
    addEventListener(event, handler) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
    },
    dispatch(event) {
      for (const handler of listeners.get(event) || []) handler();
    },
  };
}

beforeEach(() => stubGlobals());

after(() => {
  if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
  if (realWindow) Object.defineProperty(globalThis, 'window', realWindow);
  if (realMediaStream) Object.defineProperty(globalThis, 'MediaStream', realMediaStream);
});

describe('MediaController permission guard', () => {
  it('resolves with the stream when the browser answers in time', async () => {
    const stream = fakeStream([fakeTrack('audio'), fakeTrack('video')]);
    globalThis.navigator.mediaDevices.getUserMedia = async () => stream;
    const media = new MediaController({ permissionTimeoutMs: 500 });

    const result = await media._gum({ audio: true, video: true });
    assert.equal(result, stream);
  });

  it('gives up with a TimeoutError when the permission prompt never answers', async () => {
    const media = new MediaController({ permissionTimeoutMs: 60 });

    await assert.rejects(
      () => media._gum({ audio: true, video: true }),
      (error) => {
        assert.equal(error.name, 'TimeoutError');
        assert.match(error.message, /timed out/i);
        return true;
      },
    );
  });

  it('releases a stream that arrives after the timeout', async () => {
    const pending = deferred();
    globalThis.navigator.mediaDevices.getUserMedia = () => pending.promise;
    const media = new MediaController({ permissionTimeoutMs: 40 });
    const track = fakeTrack('video');
    track.stop = () => {
      track.stopped = true;
    };

    await assert.rejects(() => media._gum({ video: true }), { name: 'TimeoutError' });
    pending.resolve(fakeStream([track]));
    await new Promise((resolve) => setTimeout(resolve, 20));

    assert.equal(track.stopped, true, 'a late stream must not keep the camera on');
  });

  it('waits indefinitely when the guard is disabled', async () => {
    const media = new MediaController({ permissionTimeoutMs: 0 });
    const pending = deferred();
    globalThis.navigator.mediaDevices.getUserMedia = () => pending.promise;

    const raced = await Promise.race([
      media._gum({ audio: true }).then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 40)),
    ]);
    assert.equal(raced, 'pending');
  });

  it('falls back to the deployment default when no override is given', () => {
    assert.equal(new MediaController().permissionTimeoutMs, undefined);
  });
});

describe('screen sharing', () => {
  it('reports a clear failure when the browser has no screen capture', async () => {
    const media = new MediaController();
    globalThis.navigator.mediaDevices = { getUserMedia: async () => fakeStream([]) };

    const result = await media.startScreenShare();

    assert.equal(result.ok, false);
    assert.match(result.error, /not supported/i);
  });

  it('shares the screen, then restores the camera when it stops', async () => {
    const media = new MediaController();
    const camera = fakeTrack('video');
    media.localStream = fakeStream([camera, fakeTrack('audio')]);
    const screenTrack = fakeTrack('video');
    const events = [];
    media.onOutboundVideoChanged = (detail) => events.push(detail.isScreen);

    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => media.localStream,
      getDisplayMedia: async () => fakeStream([screenTrack]),
    };

    const started = await media.startScreenShare();
    assert.deepEqual({ ok: started.ok, presenting: media.isPresenting }, { ok: true, presenting: true });
    assert.deepEqual(
      media.getOutboundStream().getTracks().map((t) => t.kind),
      ['audio', 'video'],
    );
    assert.equal(media.getOutboundStream().getVideoTracks()[0], screenTrack);

    media.stopScreenShare();
    assert.equal(media.isPresenting, false);
    assert.equal(media.getOutboundStream().getVideoTracks()[0], camera);
    assert.deepEqual(events, [true, false]);
  });
});

describe('device switching', () => {
  it('swaps the mic track and keeps the current mute state', async () => {
    const media = new MediaController();
    const oldMic = fakeTrack('audio');
    media.localStream = fakeStream([oldMic, fakeTrack('video')]);
    media.micEnabled = false;

    const newMic = fakeTrack('audio');
    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => fakeStream([newMic]),
      enumerateDevices: async () => [
        { kind: 'audioinput', deviceId: 'mic-2', label: 'Headset' },
        { kind: 'videoinput', deviceId: 'cam-1', label: 'Webcam' },
        { kind: 'audiooutput', deviceId: 'out-1', label: 'Speakers' },
      ],
    };

    const result = await media.switchMic('mic-2');

    assert.equal(result.ok, true);
    assert.equal(media.micId, 'mic-2');
    assert.equal(oldMic.stopped, true, 'the old mic must be released');
    assert.equal(media.audioTrack, newMic);
    assert.equal(newMic.enabled, false, 'a muted mic stays muted after switching');
    assert.deepEqual(
      media.devices.map((d) => d.kind),
      ['audioinput', 'videoinput'],
      'output devices are not offered as capture devices',
    );
  });

  it('explains a device error instead of throwing', async () => {
    const media = new MediaController();
    media.localStream = null;
    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => {
        const error = new Error('no');
        error.name = 'NotReadableError';
        throw error;
      },
      enumerateDevices: async () => [],
    };

    const result = await media.switchCam('cam-1');

    assert.equal(result.ok, false);
    assert.match(result.error, /busy in another app/i);
  });

  it('survives a browser that cannot enumerate devices', async () => {
    const media = new MediaController();
    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => fakeStream([]),
      enumerateDevices: async () => {
        throw new Error('blocked');
      },
    };

    assert.deepEqual(await media.refreshDevices(), []);
    assert.deepEqual(media.devices, []);
  });
});

describe('MediaController media state', () => {  it('reports mic and camera as live only when a track exists and is on', () => {
    const media = new MediaController();
    assert.equal(media.micLive, false);
    assert.equal(media.camLive, false);

    media.localStream = fakeStream([fakeTrack('audio'), fakeTrack('video')]);
    assert.equal(media.micLive, true);
    assert.equal(media.camLive, true);

    media.micEnabled = false;
    assert.equal(media.micLive, false);
    assert.equal(media.camLive, true, 'muting the mic must not change the camera');
  });

  it('reports the camera as off when the device only provided audio', () => {
    const media = new MediaController();
    media.localStream = fakeStream([fakeTrack('audio')]);

    assert.equal(media.micLive, true);
    assert.equal(media.camLive, false);
  });

  it('destroy releases the stream and clears both toggles', async () => {
    const media = new MediaController();
    const track = fakeTrack('video');
    media.localStream = fakeStream([track]);

    media.destroy();
    assert.equal(media.localStream, null);
    assert.equal(media.micEnabled, false);
    assert.equal(media.camEnabled, false);
  });
});

describe('MediaController.capability', () => {
  it('reports the origin and the API together', () => {
    globalThis.window.isSecureContext = false;
    globalThis.navigator.mediaDevices = {};
    assert.deepEqual(MediaController.capability(), { secure: false, hasGetUserMedia: false });

    globalThis.window.isSecureContext = true;
    globalThis.navigator.mediaDevices = { getUserMedia: () => {} };
    assert.deepEqual(MediaController.capability(), { secure: true, hasGetUserMedia: true });
  });
});

describe('MediaController.queryPermission', () => {
  function withPermissions(answers) {
    globalThis.navigator.permissions = {
      query: async ({ name }) => ({ state: answers[name] ?? 'prompt' }),
    };
  }

  it('combines the camera and microphone answers', async () => {
    withPermissions({ camera: 'granted', microphone: 'granted' });
    assert.equal(await new MediaController().queryPermission(), 'granted');

    withPermissions({ camera: 'prompt', microphone: 'granted' });
    assert.equal(await new MediaController().queryPermission(), 'prompt');

    withPermissions({ camera: 'denied', microphone: 'granted' });
    assert.equal(
      await new MediaController().queryPermission(),
      'denied',
      'a denied camera still means we cannot send video',
    );
  });

  it('says unknown when the browser has no Permissions API', async () => {
    globalThis.navigator.permissions = undefined;
    assert.equal(await new MediaController().queryPermission(), 'unknown');
  });

  it('survives a query that throws', async () => {
    globalThis.navigator.permissions = {
      query: async () => {
        throw new Error('unsupported name');
      },
    };
    assert.equal(await new MediaController().queryPermission(), 'unknown');
  });
});

describe('MediaController.init on a phone over plain http', () => {
  it('refuses without asking, and says why', async () => {
    let asked = 0;
    globalThis.window.isSecureContext = false;
    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => {
        asked += 1;
        return fakeStream([]);
      },
      enumerateDevices: async () => [],
    };

    const result = await new MediaController().init({});

    assert.equal(result.ok, false);
    assert.equal(result.code, 'insecure', 'the UI needs this to explain the real cause');
    assert.match(result.error, /https/i);
    assert.equal(asked, 0, 'asking would be pointless: the browser hides the API');
  });

  it('reports codes the UI can map onto permission states', async () => {
    globalThis.window.isSecureContext = true;
    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => {
        const error = new Error('denied');
        error.name = 'NotAllowedError';
        throw error;
      },
      enumerateDevices: async () => [],
    };
    assert.equal((await new MediaController().init({})).code, 'blocked');

    globalThis.navigator.mediaDevices = {
      enumerateDevices: async () => [],
    };
    assert.equal((await new MediaController().init({})).code, 'unsupported');
  });

  it('reports success with a code of ok', async () => {
    globalThis.window.isSecureContext = true;
    globalThis.navigator.mediaDevices = {
      getUserMedia: async () => fakeStream([fakeTrack('audio'), fakeTrack('video')]),
      enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'a', label: 'Mic' }],
    };

    const result = await new MediaController().init({});

    assert.equal(result.ok, true);
    assert.equal(result.code, 'ok');
  });
});

describe('friendlyError', () => {
  it('explains every failure a person can act on', () => {
    assert.match(friendlyError({ name: 'NotAllowedError' }), /permission was blocked/i);
    assert.match(friendlyError({ name: 'NotFoundError' }), /no camera or microphone/i);
    assert.match(friendlyError({ name: 'NotReadableError' }), /busy in another app/i);
    assert.match(friendlyError({ name: 'OverconstrainedError' }), /quality/i);
    assert.match(friendlyError({ name: 'TimeoutError' }), /did not respond/i);
  });

  it('still answers something useful for an unknown failure', () => {
    assert.match(friendlyError({ name: 'WeirdError' }), /could not start/i);
    assert.match(friendlyError(undefined), /could not start/i);
  });
});

describe('friendlyScreenError', () => {
  it('talks about screens, not cameras', () => {
    assert.match(friendlyScreenError({ name: 'NotAllowedError' }), /screen sharing was blocked/i);
    assert.match(friendlyScreenError({ name: 'NotReadableError' }), /already capturing your screen/i);
    assert.match(friendlyScreenError({ name: 'NotFoundError' }), /nothing was available to share/i);
    assert.match(friendlyScreenError({ name: 'AbortError' }), /cancelled/i);
    assert.match(friendlyScreenError({ name: 'TimeoutError' }), /cancelled/i);
    assert.match(friendlyScreenError({ name: 'Whatever' }), /could not start screen sharing/i);
  });
});

afterEach(() => {
  // Nothing global is left behind: every stub lives on the objects above.
});
