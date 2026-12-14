import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { missingOutgoingKinds } from '../js/core.js';

/**
 * One-way audio.
 *
 * A WebRTC media call only carries the tracks that existed when its offer or
 * answer was created. If somebody joins while their microphone is still being
 * granted, the call is answered with no audio track — and PeerJS never
 * renegotiates on its own, so the other side hears nothing from them forever,
 * while their own outgoing audio (the other direction) works fine.
 *
 * The fix is to detect the mismatch and rebuild the call, which needs this
 * decision to be exact: too eager and every call is torn down for nothing,
 * too shy and the participant stays silent.
 */

describe('missingOutgoingKinds', () => {
  it('finds nothing to repair when the call already carries what we have', () => {
    assert.deepEqual(
      missingOutgoingKinds({ hasAudio: true, hasVideo: true, senderKinds: ['audio', 'video'] }),
      [],
    );
    assert.deepEqual(missingOutgoingKinds({ hasAudio: true, senderKinds: ['audio'] }), []);
  });

  it('spots a microphone that arrived after the call was answered', () => {
    assert.deepEqual(missingOutgoingKinds({ hasAudio: true, senderKinds: [] }), ['audio']);
    assert.deepEqual(missingOutgoingKinds({ hasAudio: true, senderKinds: ['video'] }), ['audio']);
  });

  it('spots a camera that arrived after the call was answered', () => {
    assert.deepEqual(missingOutgoingKinds({ hasVideo: true, senderKinds: ['audio'] }), ['video']);
    assert.deepEqual(missingOutgoingKinds({ hasAudio: true, hasVideo: true, senderKinds: [] }), [
      'audio',
      'video',
    ]);
  });

  it('asks for nothing when we have no media to send', () => {
    assert.deepEqual(missingOutgoingKinds({ senderKinds: [] }), []);
    assert.deepEqual(missingOutgoingKinds({ hasAudio: false, hasVideo: false }), []);
    assert.deepEqual(missingOutgoingKinds(), []);
  });

  it('ignores duplicate or unknown sender kinds', () => {
    assert.deepEqual(
      missingOutgoingKinds({ hasAudio: true, senderKinds: ['audio', 'audio', 'data'] }),
      [],
    );
    assert.deepEqual(missingOutgoingKinds({ hasAudio: true, senderKinds: 'audio' }), ['audio']);
  });

  it('reports both kinds once each, in a stable order', () => {
    assert.deepEqual(missingOutgoingKinds({ hasVideo: true, hasAudio: true, senderKinds: [] }), [
      'audio',
      'video',
    ]);
  });
});