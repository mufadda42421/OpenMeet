import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  describeMediaPermission,
  detectPlatform,
  mediaStateFor,
  permissionStateFromError,
} from '../js/core.js';

/**
 * Why this file exists.
 *
 * On a phone, OpenMeet is usually opened over plain http:// on the local network.
 * Browsers refuse camera and microphone on that origin — no prompt is ever shown,
 * and "allow permissions in your browser" is advice the person cannot follow.
 * iOS additionally blocks sound from playing until the page has seen a real tap.
 *
 * These tests pin the decisions that turn those browser rules into an honest
 * message with steps a person can actually take.
 */

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const MAC_TOUCH_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

describe('detectPlatform', () => {
  it('recognizes phones and tablets', () => {
    assert.equal(detectPlatform(IPHONE_UA), 'ios');
    assert.equal(detectPlatform(ANDROID_UA), 'android');
    assert.equal(detectPlatform('Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X)'), 'ios');
  });

  it('treats iPadOS Safari, which claims to be a Mac, as iOS', () => {
    assert.equal(detectPlatform(IPAD_DESKTOP_UA), 'ios', 'iPadOS Safari still sends Mobile');
    assert.equal(
      detectPlatform(MAC_TOUCH_UA, { maxTouchPoints: 5 }),
      'ios',
      'other iPadOS browsers send no Mobile token, so the touch hint decides',
    );
    assert.equal(detectPlatform(MAC_TOUCH_UA, { maxTouchPoints: 0 }), 'desktop');
  });

  it('leaves real computers alone', () => {
    assert.equal(detectPlatform(DESKTOP_UA), 'desktop');
    assert.equal(detectPlatform(MAC_UA), 'desktop');
    assert.equal(detectPlatform(''), 'desktop');
    assert.equal(detectPlatform(undefined), 'desktop');
  });
});

describe('mediaStateFor', () => {
  it('reports an insecure origin before anything else', () => {
    assert.equal(
      mediaStateFor({ secure: false, hasGetUserMedia: true, permission: 'granted' }),
      'insecure',
      'http on the LAN can never prompt, however the permission is set',
    );
    assert.equal(
      mediaStateFor({ secure: false, hasGetUserMedia: false }),
      'insecure',
      'Chrome hides navigator.mediaDevices on http, and that is not a browser problem',
    );
  });

  it('reports a browser without media capture', () => {
    assert.equal(mediaStateFor({ secure: true, hasGetUserMedia: false }), 'unsupported');
  });

  it('maps the Permissions API answer onto a state', () => {
    const base = { secure: true, hasGetUserMedia: true };
    assert.equal(mediaStateFor({ ...base, permission: 'granted' }), 'granted');
    assert.equal(mediaStateFor({ ...base, permission: 'denied' }), 'blocked');
    assert.equal(mediaStateFor({ ...base, permission: 'prompt' }), 'prompt');
  });

  it('asks when the browser cannot tell us', () => {
    const base = { secure: true, hasGetUserMedia: true };
    assert.equal(mediaStateFor({ ...base, permission: 'unknown' }), 'prompt');
    assert.equal(mediaStateFor(base), 'prompt');
    assert.equal(mediaStateFor({ ...base, permission: 'nonsense' }), 'prompt');
  });

  it('survives being called with nothing', () => {
    assert.equal(mediaStateFor(), 'unsupported');
  });
});

describe('permissionStateFromError', () => {
  it('maps every failure code a controller can report', () => {
    assert.equal(permissionStateFromError('blocked'), 'blocked');
    assert.equal(permissionStateFromError('insecure'), 'insecure');
    assert.equal(permissionStateFromError('unsupported'), 'unsupported');
    assert.equal(permissionStateFromError('unavailable'), 'unavailable');
    assert.equal(permissionStateFromError('timeout'), 'timeout');
    assert.equal(permissionStateFromError('ok'), 'granted');
  });

  it('falls back to a prompt for anything unrecognized', () => {
    for (const value of ['', null, undefined, 'weird', 42]) {
      assert.equal(permissionStateFromError(value), 'prompt');
    }
  });
});

describe('describeMediaPermission', () => {
  const states = [
    'ready',
    'prompt',
    'granted',
    'blocked',
    'insecure',
    'unsupported',
    'unavailable',
    'timeout',
  ];

  it('always answers with a title and a message', () => {
    for (const state of states) {
      const help = describeMediaPermission({ state, platform: 'desktop' });
      assert.ok(help.title.length > 8, `${state} needs a title`);
      assert.ok(help.message.length > 20, `${state} needs a message`);
      assert.ok(['ok', 'info', 'error'].includes(help.tone), `${state} needs a tone`);
      assert.ok(['request', 'reload', 'dismiss'].includes(help.action), `${state} needs an action`);
      assert.ok(help.actionLabel.length > 3, `${state} needs a button label`);
    }
  });

  it('offers to ask for permission when nothing is decided yet', () => {
    const help = describeMediaPermission({ state: 'prompt', platform: 'ios' });
    assert.equal(help.action, 'request');
    assert.equal(help.tone, 'info');
    assert.match(help.title, /allow|camera and microphone/i);
  });

  it('gives iOS steps that exist on iOS', () => {
    const ios = describeMediaPermission({ state: 'blocked', platform: 'ios' });
    assert.equal(ios.tone, 'error');
    assert.equal(ios.action, 'reload');
    const joined = ios.steps.join(' ');
    assert.match(joined, /Website Settings|aA/i);

    const android = describeMediaPermission({ state: 'blocked', platform: 'android' });
    assert.match(android.steps.join(' '), /padlock|lock|Permissions/i);

    const desktop = describeMediaPermission({ state: 'blocked', platform: 'desktop' });
    assert.match(desktop.steps.join(' '), /padlock|lock/i);
  });

  it('explains the insecure-origin problem instead of blaming permissions', () => {
    const help = describeMediaPermission({ state: 'insecure', platform: 'android' });
    assert.equal(help.tone, 'error');
    assert.match(help.message, /https/i);
    assert.match(help.title, /secure/i);
    assert.doesNotMatch(help.message, /allow permissions in your browser/i);
    assert.ok(
      help.steps.some((step) => /https:\/\//i.test(step)),
      'the steps must show how to get onto https',
    );
  });

  it('treats a granted microphone as good news', () => {
    const help = describeMediaPermission({ state: 'granted', platform: 'android' });
    assert.equal(help.tone, 'ok');
    assert.equal(help.action, 'dismiss');
  });

  it('suggests a supported browser when the API is missing', () => {
    const help = describeMediaPermission({ state: 'unsupported', platform: 'desktop' });
    assert.match(help.message, /browser/i);
    assert.equal(help.action, 'dismiss');
  });

  it('defaults to the desktop copy and to a prompt', () => {
    const help = describeMediaPermission();
    assert.equal(help.action, 'request');
    const unknown = describeMediaPermission({ state: 'not-a-state', platform: 'desktop' });
    assert.equal(unknown.action, 'request');
  });
});
