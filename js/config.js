/**
 * Deployment configuration.
 *
 * OpenMeet needs no server of its own. The public PeerJS broker is used only to
 * exchange connection metadata (SDP/ICE); audio, video, chat and reactions travel
 * directly between browsers.
 *
 * Advanced deployments can point `peer` at a self-hosted PeerJS-compatible
 * server, or add TURN servers to `iceServers` for restrictive networks.
 */

export const CONFIG = Object.freeze({
  /** PeerJS signaling endpoint. Set to your own server for a private deployment. */
  peer: Object.freeze({
    host: '0.peerjs.com',
    port: 443,
    path: '/',
    secure: true,
    key: 'peerjs',
    debug: 0,
  }),

  /**
   * ICE servers used for NAT traversal. STUN is enough for most home and office
   * networks. Add TURN credentials here if guests on strict carrier-grade NAT
   * cannot connect.
   */
  iceServers: Object.freeze([
    Object.freeze({ urls: 'stun:stun.l.google.com:19302' }),
    Object.freeze({ urls: 'stun:stun.cloudflare.com:3478' }),
  ]),

  /** Media constraints. Kept conservative so laptops and phones can join fast. */
  media: Object.freeze({
    audio: Object.freeze({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    }),
    video: Object.freeze({
      width: Object.freeze({ ideal: 1280 }),
      height: Object.freeze({ ideal: 720 }),
      frameRate: Object.freeze({ ideal: 30, max: 30 }),
      facingMode: 'user',
    }),
    /**
     * A suppressed permission prompt never resolves or rejects, which would leave
     * the lobby stuck on its initial state. Give up after this long and let the
     * person join without media. `0` disables the guard.
     */
    permissionTimeoutMs: 12_000,
  }),

  /** Full-mesh rooms are bandwidth-bound; this is a soft guard, not a hard cap. */
  recommendedMaxParticipants: 8,

  /** How long to wait for the host to answer before telling the guest. */
  hostConnectTimeoutMs: 20_000,

  /** Avatar render size in the room. */
  avatarSize: 192,
});

export default CONFIG;
