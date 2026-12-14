import {
  FILTERS,
  describeMediaPermission,
  detectPlatform,
  extractMeetingCode,
  formatDuration,
  generateMeetingCode,
  hostPeerId,
  initialsFor,
  mediaStateFor,
  meetingLink,
  permissionStateFromError,
  resolveJoinMode,
  sanitizeChatText,
  sanitizeName,
} from './core.js';
import { CONFIG } from './config.js';
import { loadProfile, loadSettings, saveProfile, saveSettings } from './store.js';
import { paintAvatar, prepareAvatar } from './avatar.js';
import { currentTheme, initTheme, setTheme } from './theme.js';
import { MediaController } from './media.js';
import { Mesh } from './mesh.js';
import { TileManager } from './tiles.js';
import {
  $,
  $$,
  copyText,
  el,
  formatClock,
  iconSvg,
  setIcon,
  setSoundEnabled,
  sounds,
  toast,
} from './ui.js';

/* ------------------------------------------------------------------ context */

const params = new URLSearchParams(window.location.search);
const joinMode = resolveJoinMode({ code: params.get('code'), host: params.get('host') });
let code = joinMode.code;

if (joinMode.mode === 'host' && !code) {
  code = generateMeetingCode();
  const url = new URL(window.location.href);
  url.searchParams.set('code', code);
  window.history.replaceState(null, '', url);
}

// A supplied code that does not parse must never turn into a different room.
const invalidCode = joinMode.mode === 'invalid';
const isHost = joinMode.mode === 'host' && Boolean(code);
const hostId = code ? hostPeerId(code) : '';

let profile = loadProfile();
let settings = loadSettings();
let activeFilter = FILTERS.some((filter) => filter.id === settings.filter) ? settings.filter : 'none';

const media = new MediaController();
/** @type {Mesh | null} */
let mesh = null;
/** @type {TileManager | null} */
let tiles = null;

let joined = false;
let leaving = false;
let handRaised = false;
let panelView = '';
let unread = 0;
let startedAt = 0;
let timerId = 0;
let pendingAvatar = null;
let retryAsGuest = false;
let crowdedNoticed = false;
/** One of MEDIA_STATES: what the browser says about camera/microphone access. */
let mediaState = 'prompt';
/** True while a remote stream is known to be blocked from playing. */
let soundBlocked = false;

const knownPeers = new Map();

/* ------------------------------------------------------------------- helpers */

function inviteUrl() {
  return meetingLink(new URL('meeting.html', window.location.href).toString(), code);
}

function setFirstText(node, text) {
  if (!node) return;
  const first = Array.from(node.childNodes).find((child) => child.nodeType === Node.TEXT_NODE);
  if (first) first.nodeValue = text;
  else node.prepend(document.createTextNode(text));
}

/** Dock buttons keep their label in a span, so update that instead of the icon row. */
function setButtonLabel(button, text) {
  if (!button) return;
  const label = button.querySelector('.dock-btn__label');
  if (label) label.textContent = text;
  else setFirstText(button, text);
}

function isTyping() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  return (
    active.tagName === 'INPUT' ||
    active.tagName === 'TEXTAREA' ||
    active.tagName === 'SELECT' ||
    active.isContentEditable
  );
}

/* ------------------------------------------------------------------- overlays */

function showConnecting(title, text) {
  const overlay = $('[data-connecting]');
  if (!overlay) return;
  if (title) $('[data-connecting-title]').textContent = title;
  if (text) $('[data-connecting-text]').textContent = text;
  overlay.hidden = false;
}

function hideConnecting() {
  const overlay = $('[data-connecting]');
  if (overlay) overlay.hidden = true;
}

/**
 * @param {{title: string, text: string, rejoin?: boolean}} options
 */
function showEnded({ title, text, rejoin = true }) {
  hideConnecting();
  const overlay = $('[data-ended]');
  if (!overlay) return;
  $('[data-ended-title]').textContent = title;
  $('[data-ended-text]').textContent = text;
  paintAvatar($('[data-ended-avatar]'), profile, initialsFor);
  const rejoinButton = $('[data-rejoin]');
  if (rejoinButton) rejoinButton.hidden = !rejoin;
  overlay.hidden = false;
  $('[data-lobby]').hidden = true;
  $('[data-room]').hidden = true;
  document.body.classList.remove('is-lobby');
  stopTimer();
}

/* -------------------------------------------------------------------- profile */

function paintProfiles() {
  paintAvatar($('[data-lobby-profile-avatar]'), profile, initialsFor);
  paintAvatar($('[data-lobby-avatar]'), profile, initialsFor);
  const lobbyName = $('[data-lobby-profile-name]');
  if (lobbyName) lobbyName.textContent = profile.name || 'Set your name';

  paintAvatar($('[data-settings-avatar]'), profile, initialsFor);
  const settingsName = $('[data-settings-name]');
  if (settingsName) settingsName.textContent = profile.name || 'No name yet';

  paintAvatar(
    $('[data-profile-preview]'),
    { name: profile.name, avatar: pendingAvatar === null ? profile.avatar : pendingAvatar },
    initialsFor,
  );

  const nameInput = $('[data-name-input]');
  if (nameInput && document.activeElement !== nameInput && !joined) nameInput.value = profile.name;
}

function openProfileDialog() {
  const dialog = $('[data-profile-dialog]');
  if (!dialog) return;
  pendingAvatar = null;
  paintProfiles();
  const input = $('[data-profile-input]');
  if (input) input.value = profile.name;
  const error = $('[data-profile-error]');
  if (error) error.textContent = '';
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => input?.focus(), 40);
}

function closeProfileDialog() {
  const dialog = $('[data-profile-dialog]');
  if (dialog?.open) dialog.close();
  pendingAvatar = null;
}

async function handleAvatarFile(file) {
  if (!file) return;
  const error = $('[data-profile-error]');
  const result = await prepareAvatar(file, 192);
  if (!result.ok) {
    if (error) error.textContent = result.error;
    toast(result.error, 'error');
    return;
  }
  pendingAvatar = result.dataUrl;
  if (error) error.textContent = '';
  paintProfiles();
}

function saveProfileFromDialog(event) {
  event.preventDefault();
  const input = $('[data-profile-input]');
  const error = $('[data-profile-error]');
  const name = sanitizeName(input?.value);
  if (!name) {
    if (error) error.textContent = 'A display name is required.';
    input?.focus();
    return;
  }
  profile = saveProfile({
    name,
    avatar: pendingAvatar === null ? profile.avatar : pendingAvatar,
  });
  pendingAvatar = null;
  paintProfiles();
  renderSelf();
  updatePeople();
  mesh?.rename(profile);
  closeProfileDialog();
  toast('Profile updated for this meeting.', 'success');
}

/* ---------------------------------------------------------------------- lobby */

function paintMediaButtons() {
  const micButtons = [$('[data-lobby-mic]'), $('[data-mic]')];
  const micOn = media.micLive;
  const micBlocked = !media.hasAudio;
  for (const button of micButtons) {
    if (!button) continue;
    button.classList.toggle('is-off', !micOn);
    button.setAttribute('aria-pressed', micOn ? 'true' : 'false');
    setIcon(button, micOn ? 'i-mic' : 'i-mic-off');
    button.setAttribute(
      'aria-label',
      micBlocked ? 'Microphone unavailable' : micOn ? 'Mute microphone' : 'Unmute microphone',
    );
  }
  const micLabel = $('[data-mic-label]');
  if (micLabel) micLabel.textContent = micOn ? 'Mute' : micBlocked ? 'Muted' : 'Unmute';

  const camButtons = [$('[data-lobby-cam]'), $('[data-cam]')];
  const camOn = media.camLive;
  const camBlocked = !media.hasVideo;
  for (const button of camButtons) {
    if (!button) continue;
    button.classList.toggle('is-off', !camOn);
    button.setAttribute('aria-pressed', camOn ? 'true' : 'false');
    setIcon(button, camOn ? 'i-video' : 'i-video-off');
    button.setAttribute(
      'aria-label',
      camBlocked ? 'Camera unavailable' : camOn ? 'Turn camera off' : 'Turn camera on',
    );
  }
  const camLabel = $('[data-cam-label]');
  if (camLabel) camLabel.textContent = camOn ? 'Camera' : 'Camera off';

  const mirror = $('[data-lobby-mirror]');
  if (mirror) mirror.setAttribute('aria-pressed', settings.mirror ? 'true' : 'false');
}

function paintPreview() {
  const video = /** @type {HTMLVideoElement | null} */ ($('[data-lobby-video]'));
  const placeholder = $('[data-lobby-placeholder]');
  const live = $('[data-lobby-live]');
  const showVideo = Boolean(media.localStream && media.hasVideo && media.camEnabled);

  if (video) {
    video.srcObject = media.localStream;
    video.classList.toggle('is-on', showVideo);
    video.style.transform = settings.mirror ? 'scaleX(-1)' : 'none';
    if (showVideo) video.play().catch(() => {});
  }
  if (placeholder) placeholder.hidden = showVideo;
  if (live) live.hidden = !showVideo;

  const avatar = $('[data-lobby-avatar]');
  paintAvatar(avatar, profile, initialsFor);
  const placeholderText = $('[data-lobby-placeholder-text]');
  if (placeholderText) {
    if (media.localStream) {
      placeholderText.textContent =
        'Your camera is off. You can join with audio only, or turn the camera on below.';
    } else if (mediaState === 'insecure') {
      // Saying "camera and microphone are unavailable" here sends people looking
      // for a device problem; the real cause is the http:// address.
      placeholderText.textContent =
        'Your voice needs an https:// address. Over http:// the browser blocks the microphone before asking — you can still watch, listen and chat.';
    } else {
      placeholderText.textContent =
        'Camera and microphone are unavailable. You can still join to chat and react.';
    }
  }
  paintMediaButtons();
}

function fillDeviceSelect(select, kind, selected) {
  if (!select) return;
  select.replaceChildren();
  select.append(
    el('option', { value: '', text: kind === 'audioinput' ? 'Default microphone' : 'Default camera' }),
  );
  const devices = media.devices.filter((device) => device.kind === kind);
  devices.forEach((device, index) => {
    const label =
      device.label || `${kind === 'audioinput' ? 'Microphone' : 'Camera'} ${index + 1}`;
    select.append(el('option', { value: device.deviceId, text: label }));
  });
  const values = Array.from(select.options).map((option) => option.value);
  select.value = values.includes(selected) ? selected : '';
}

function paintDevices() {
  fillDeviceSelect($('[data-mic-select]'), 'audioinput', settings.micId);
  fillDeviceSelect($('[data-cam-select]'), 'videoinput', settings.camId);
  fillDeviceSelect($('[data-settings-mic]'), 'audioinput', settings.micId);
  fillDeviceSelect($('[data-settings-cam]'), 'videoinput', settings.camId);
}

async function switchDevice(kind, deviceId) {
  const result = kind === 'audio' ? await media.switchMic(deviceId) : await media.switchCam(deviceId);
  if (!result.ok) toast(result.error, 'error');
  settings = saveSettings(kind === 'audio' ? { micId: deviceId } : { camId: deviceId });
  paintDevices();
  paintMediaButtons();
  paintPreview();
}

async function initLobby() {
  media.onDevicesChanged = () => paintDevices();
  media.onOutboundVideoChanged = handleOutboundVideoChange;
  media.onOutboundAudioChanged = ({ track }) => {
    if (joined && mesh) {
      mesh.replaceOutgoingTrack(track);
      // A call answered before the microphone existed has no audio sender at
      // all, and PeerJS will not renegotiate — rebuild it so this person is heard.
      mesh.syncOutgoing();
    }
    if (joined) renderSelf();
  };

  const { secure, hasGetUserMedia } = MediaController.capability();
  const permission = await media.queryPermission();
  mediaState = mediaStateFor({ secure, hasGetUserMedia, permission });
  paintDevices();
  paintPreview();
  paintMediaNotice();

  // Already trusted: connect silently, the way a return visit should behave.
  if (mediaState === 'granted') {
    const result = await requestMedia({ announce: false });
    if (result.warning) toast(result.warning, 'info');
    return;
  }

  // Everything else needs a gesture: the dialog's button is that gesture, and on
  // a phone it is also the only place the browser will show its own prompt.
  openPermissionDialog({ force: true });
}

/* ----------------------------------------------------------------------- room */

function renderSelf() {
  if (!tiles) return;
  const stream = media.isPresenting ? media.getOutboundStream() : media.localStream;
  const state = {
    self: true,
    name: profile.name,
    avatar: profile.avatar,
    stream,
    mic: media.micLive,
    cam: media.camLive,
    hand: handRaised,
    filter: activeFilter,
    presenting: media.isPresenting,
    host: isHost,
  };
  if (!tiles.tiles.has('self')) tiles.ensureSelf(state);
  else tiles.updateSelf(state);
  paintMediaButtons();
  paintPresent();
  paintHand();
}

function paintPresent() {
  const button = $('[data-present]');
  if (!button) return;
  const on = media.isPresenting;
  button.classList.toggle('is-active', on);
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
  button.setAttribute('aria-label', on ? 'Stop sharing your screen' : 'Share your screen');
  setButtonLabel(button, on ? 'Stop' : 'Present');
}

function paintHand() {
  const button = $('[data-hand]');
  if (!button) return;
  button.classList.toggle('is-active', handRaised);
  button.setAttribute('aria-pressed', handRaised ? 'true' : 'false');
  button.setAttribute('aria-label', handRaised ? 'Lower hand' : 'Raise hand');
  setButtonLabel(button, handRaised ? 'Lower' : 'Raise');
  if (mesh) mesh.handRaised = handRaised;
}

function toggleMic() {
  if (!media.hasAudio) {
    toast('No microphone is available. Check permissions and devices.', 'error');
    return;
  }
  const enabled = media.toggleMic();
  paintPreview();
  renderSelf();
  if (joined && mesh) {
    mesh.currentFilter = activeFilter;
    mesh.sendState({ filter: activeFilter });
  }
  toast(enabled ? 'Microphone on' : 'Microphone muted', 'info');
}

function toggleCam() {
  if (!media.hasVideo) {
    toast('No camera is available. Check permissions and devices.', 'error');
    return;
  }
  const enabled = media.toggleCam();
  paintPreview();
  renderSelf();
  if (joined && mesh) {
    mesh.currentFilter = activeFilter;
    mesh.sendState({ filter: activeFilter });
  }
  toast(enabled ? 'Camera on' : 'Camera off', 'info');
}

function toggleHand() {
  handRaised = !handRaised;
  paintHand();
  if (joined && mesh) {
    mesh.sendState({ hand: handRaised, filter: activeFilter });
  }
  if (handRaised) sounds.raise();
}

function toggleMirror() {
  settings = saveSettings({ mirror: !settings.mirror });
  tiles?.setMirror(settings.mirror);
  paintPreview();
  const checkbox = $('[data-settings-mirror]');
  if (checkbox) checkbox.checked = settings.mirror;
  toast(settings.mirror ? 'Self-view mirrored' : 'Self-view unmirrored', 'info');
}

function toggleSound() {
  settings = saveSettings({ sound: !settings.sound });
  setSoundEnabled(settings.sound);
  const checkbox = $('[data-settings-sound]');
  if (checkbox) checkbox.checked = settings.sound;
  toast(settings.sound ? 'Sounds on' : 'Sounds off', 'info');
}

async function togglePresent() {
  if (media.isPresenting) {
    media.stopScreenShare();
    toast('Screen sharing stopped.', 'info');
    return;
  }
  const result = await media.startScreenShare();
  if (!result.ok) toast(result.error, 'error');
  else toast('You are presenting to the room.', 'success');
}

function handleOutboundVideoChange({ track, isScreen }) {
  if (joined && mesh) {
    mesh.replaceOutgoingVideo(track);
    mesh.syncOutgoing();
    mesh.currentFilter = activeFilter;
    mesh.sendState({ presenting: isScreen, filter: activeFilter });
  }
  if (joined) renderSelf();
  paintPresent();
}

/* ----------------------------------------------------------------------- mesh */

function syncPeers() {
  if (!mesh || !tiles) return;
  const peers = mesh.getPeers();
  const seen = new Set();

  for (const peer of peers) {
    seen.add(peer.id);
    tiles.upsertPeer(peer);
    if (!knownPeers.has(peer.id)) {
      knownPeers.set(peer.id, peer.name);
      if (joined) {
        addSystemMessage(`${peer.name || 'Someone'} joined the meeting`);
        sounds.join();
      }
    } else if (peer.name) {
      knownPeers.set(peer.id, peer.name);
    }
  }

  for (const id of Array.from(knownPeers.keys())) {
    if (!seen.has(id)) knownPeers.delete(id);
  }

  for (const id of Array.from(tiles.tiles.keys())) {
    if (id !== 'self' && !seen.has(id)) tiles.removePeer(id);
  }

  updatePeople();
  updateHandBanner();
  paintSoundPrompt();
}

function updatePeople() {
  const list = $('[data-people-list]');
  if (!list) return;
  const peers = mesh ? mesh.getPeers() : [];
  const total = peers.length + 1;

  const rows = [];
  rows.push(personRow({ ...profile, self: true, host: isHost, mic: media.micLive, hand: handRaised, presenting: media.isPresenting }));
  for (const peer of peers) rows.push(personRow(peer));

  list.replaceChildren(...rows);

  const countBadge = $('[data-people-count]');
  if (countBadge) {
    countBadge.textContent = String(total);
    countBadge.hidden = total < 2;
  }
  const tabCount = $('[data-people-tab-count]');
  if (tabCount) tabCount.textContent = total > 1 ? `(${total})` : '';

  if (!crowdedNoticed && total > CONFIG.recommendedMaxParticipants) {
    crowdedNoticed = true;
    toast('This room is getting large for peer-to-peer. Beyond eight people calls can degrade.', 'info');
  }
}

function personRow(person) {
  const state = person.presenting
    ? 'Presenting'
    : person.self
      ? person.host
        ? 'You · host'
        : 'You'
      : person.host
        ? 'Host'
        : 'In the meeting';

  const icons = [];
  const micIcon = iconSvg(person.mic === false ? 'i-mic-off' : 'i-mic');
  if (person.mic === false) micIcon.classList.add('is-off');
  icons.push(micIcon);

  if (person.hand) {
    const handIcon = iconSvg('i-hand');
    handIcon.classList.add('person__hand');
    icons.push(handIcon);
  }

  const avatar = el('span', { class: 'avatar', 'aria-hidden': 'true' });
  paintAvatar(avatar, { name: person.name, avatar: person.avatar }, initialsFor);

  const row = el('div', { class: 'person' }, [
    avatar,
    el('div', { class: 'person__meta' }, [
      el('span', { class: 'person__name', text: person.name || 'Guest' }),
      el('span', { class: 'person__state', text: state }),
    ]),
    el('div', { class: 'person__icons' }, icons),
  ]);
  if (person.host) row.append(el('span', { class: 'person__host', text: 'HOST' }));
  return row;
}

function updateHandBanner() {
  const banner = $('[data-hand-banner]');
  if (!banner) return;
  const peers = mesh ? mesh.getPeers().filter((peer) => peer.hand) : [];
  if (peers.length === 0) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  const text = $('[data-hand-banner-text]');
  if (text) {
    text.textContent =
      peers.length === 1 ? `${peers[0].name || 'Someone'} raised a hand` : `${peers.length} hands raised`;
  }
  const lower = $('[data-lower-all]');
  if (lower) lower.hidden = !isHost;
}

function addSystemMessage(text) {
  addChatMessage({ text, system: true });
}

function addChatMessage({ name, text, at, self = false, system = false }) {
  const list = $('[data-chat-list]');
  if (!list) return;
  list.querySelector('.chat-empty')?.remove();

  let node;
  if (system) {
    node = el('article', { class: 'chat-msg chat-msg--system' }, [el('span', { text })]);
  } else {
    node = el(
      'article',
      { class: `chat-msg${self ? ' chat-msg--self' : ''}` },
      [
        el('div', { class: 'chat-msg__head' }, [
          el('span', { class: 'chat-msg__author', text: name || 'Guest' }),
          el('span', { class: 'chat-msg__time', text: formatClock(at || Date.now()) }),
        ]),
        el('p', { class: 'chat-msg__bubble', text }),
      ],
    );
  }
  list.append(node);
  while (list.children.length > 400) list.firstElementChild?.remove();
  list.scrollTop = list.scrollHeight;

  if (!system && !self && !(panelView === 'chat' && panelOpen())) {
    unread += 1;
    paintUnread();
  }
}

function paintUnread() {
  const badge = $('[data-chat-badge]');
  if (!badge) return;
  badge.hidden = unread === 0;
  badge.textContent = unread > 9 ? '9+' : String(unread);
}

/** Open or close the emoji tray (shared by the dock button and the R key). */
function toggleReactionTray() {
  const tray = $('[data-reaction-tray]');
  if (!tray) return;
  const open = tray.hidden;
  closeFilters();
  tray.hidden = !open;
  $('[data-reactions-toggle]')?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

/** Fill the screen with the video grid (the F key). */
function toggleStageFullscreen() {
  const stage = $('.stage');
  if (!stage) return;
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
    return;
  }
  stage.requestFullscreen?.().catch(() => {
    toast('This browser blocked fullscreen. Press F11 for a full window instead.', 'info');
  });
}

function showReaction(emoji, who) {
  const layer = $('[data-reactions]');
  if (!layer) return;
  const node = el('span', { class: 'reaction-float' }, [
    el('span', { text: emoji }),
    el('span', { class: 'reaction-float__who', text: who || '' }),
  ]);
  node.style.left = `${12 + Math.random() * 72}%`;
  layer.append(node);
  window.setTimeout(() => node.remove(), 2800);
}

function sendChat() {
  const input = /** @type {HTMLTextAreaElement | null} */ ($('[data-chat-input]'));
  if (!input) return;
  const text = sanitizeChatText(input.value);
  if (!text) return;
  if (mesh) mesh.sendChat(text);
  addChatMessage({ name: profile.name || 'You', text, at: Date.now(), self: true });
  input.value = '';
  input.style.height = '';
}

function onChatMessage(message) {
  addChatMessage({ name: message.name, text: message.text, at: message.at });
  sounds.message();
}

/* ---------------------------------------------------------------------- panel */

function panelOpen() {
  return Boolean($('[data-panel]')?.classList.contains('is-open'));
}

function openPanel(view) {
  panelView = view;
  const panel = $('[data-panel]');
  if (!panel) return;
  panel.classList.add('is-open');
  panel.setAttribute('aria-hidden', 'false');
  document.body.classList.add('panel-open');

  for (const tab of $$('[data-tab]')) {
    const active = tab.dataset.tab === view;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  for (const pane of $$('[data-view]')) {
    pane.hidden = pane.dataset.view !== view;
  }
  const title = $('[data-panel-title]');
  if (title) title.textContent = view === 'chat' ? 'Chat' : 'People';
  const foot = $('[data-chat-foot]');
  if (foot) foot.hidden = view !== 'chat';
  $('[data-open-chat]')?.setAttribute('aria-expanded', view === 'chat' ? 'true' : 'false');
  $('[data-open-people]')?.setAttribute('aria-expanded', view === 'people' ? 'true' : 'false');

  if (view === 'chat') {
    unread = 0;
    paintUnread();
    const list = $('[data-chat-list]');
    if (list) list.scrollTop = list.scrollHeight;
    window.setTimeout(() => $('[data-chat-input]')?.focus(), 120);
  }
  if (view === 'people') updatePeople();
}

function closePanel() {
  const panel = $('[data-panel]');
  if (!panel) return;
  panel.classList.remove('is-open');
  panel.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('panel-open');
  panelView = '';
  $('[data-open-chat]')?.setAttribute('aria-expanded', 'false');
  $('[data-open-people]')?.setAttribute('aria-expanded', 'false');
}

/* --------------------------------------------------------------------- trays */

function closeTray() {
  const tray = $('[data-reaction-tray]');
  if (tray) tray.hidden = true;
  $('[data-reactions-toggle]')?.setAttribute('aria-expanded', 'false');
}

function closeFilters() {
  const sheet = $('[data-filter-sheet]');
  if (sheet) sheet.hidden = true;
  $('[data-filters-toggle]')?.setAttribute('aria-expanded', 'false');
}

function buildFilters() {
  const wrap = $('[data-filters]');
  if (!wrap) return;
  wrap.replaceChildren();
  for (const filter of FILTERS) {
    const swatch = el('span', { class: 'filter-chip__swatch' });
    swatch.style.filter = filter.css;
    const chip = el('button', { class: 'filter-chip', type: 'button' }, [
      swatch,
      el('span', { text: filter.label }),
    ]);
    chip.dataset.filter = filter.id;
    chip.addEventListener('click', () => selectFilter(filter.id));
    wrap.append(chip);
  }
  paintFilters();
}

function paintFilters() {
  for (const chip of $$('[data-filter]')) {
    const active = chip.dataset.filter === activeFilter;
    chip.classList.toggle('is-active', active);
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function selectFilter(id) {
  activeFilter = FILTERS.some((filter) => filter.id === id) ? id : 'none';
  settings = saveSettings({ filter: activeFilter });
  paintFilters();
  renderSelf();
  if (joined && mesh) {
    mesh.currentFilter = activeFilter;
    mesh.sendState({ filter: activeFilter });
  }
}

/* ------------------------------------------------------------------- settings */

function openSettings() {
  paintDevices();
  paintProfiles();
  const mirror = $('[data-settings-mirror]');
  if (mirror) mirror.checked = settings.mirror;
  const sound = $('[data-settings-sound]');
  if (sound) sound.checked = settings.sound;
  const theme = $('[data-settings-theme]');
  if (theme) theme.checked = currentTheme() === 'light';
  const dialog = $('[data-settings-dialog]');
  if (dialog && !dialog.open) dialog.showModal();
}

function closeSettings() {
  const dialog = $('[data-settings-dialog]');
  if (dialog?.open) dialog.close();
}

/* ------------------------------------------------------------------ connecting */

function startTimer() {
  stopTimer();
  startedAt = Date.now();
  const timer = $('[data-timer]');
  if (timer) timer.hidden = false;
  const value = $('[data-timer-value]');
  const tick = () => {
    if (value) value.textContent = formatDuration(Date.now() - startedAt);
  };
  tick();
  timerId = window.setInterval(tick, 1000);
}

function stopTimer() {
  window.clearInterval(timerId);
  timerId = 0;
}

async function joinMeeting() {
  if (joined) return;
  const nameInput = $('[data-name-input]');
  const name = sanitizeName(nameInput?.value) || profile.name;
  if (!name) {
    toast('Add a display name before joining.', 'error');
    nameInput?.focus();
    return;
  }

  profile = saveProfile({ name, avatar: profile.avatar });
  settings = saveSettings({
    micId: media.micId,
    camId: media.camId,
    filter: activeFilter,
  });
  paintProfiles();

  joined = true;
  document.body.classList.remove('is-lobby');
  $('[data-lobby]').hidden = true;
  $('[data-room]').hidden = false;

  const grid = $('[data-tile-grid]');
  if (!grid) {
    showEnded({ title: 'This page is incomplete', text: 'Reload OpenMeet and try again.', rejoin: false });
    return;
  }

  tiles = new TileManager({ grid, onPlaybackBlocked: handlePlaybackBlocked });
  tiles.setMirror(settings.mirror);
  renderSelf();

  showConnecting(
    'Connecting…',
    isHost
      ? 'Opening your room and waiting for the signaling broker.'
      : 'Finding the host and opening direct connections.',
  );

  mesh = new Mesh({
    code,
    hostId,
    isHost,
    identity: profile,
    media,
  });
  mesh.currentFilter = activeFilter;
  mesh.handRaised = handRaised;
  wireMesh(mesh);

  try {
    await mesh.start();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The meeting could not connect.';
    showEnded({ title: 'Could not connect', text: message, rejoin: true });
    return;
  }

  hideConnecting();
  startTimer();
  sounds.join();
  if (isHost) {
    toast('Meeting started. Share the code or invite link.', 'success');
  } else {
    toast('You are in. Say hello.', 'success');
    // Being "in" is not the same as being connected: if the host has not joined
    // yet, keep saying so instead of leaving an empty room with no explanation.
    if (!hostConnected()) showConnecting('Waiting for the host', 'The room opens as soon as the host clicks Join now.');
  }
  updatePeople();
  paintSoundPrompt();
  // Calls placed before our media existed carry no audio track; repair them now.
  mesh?.syncOutgoing();

  if (!media.localStream) {
    toast('You joined without camera or mic. You can still use chat and reactions.', 'info');
  } else if (!media.hasAudio) {
    toast('No microphone is available, so other people cannot hear you. Check the device, then reload.', 'error');
  }
}

/** Is the guest actually connected to the host (or are we the host)? */
function hostConnected() {
  if (isHost) return true;
  if (!mesh) return false;
  return mesh.getPeers().some((peer) => peer.host === true);
}

/* ------------------------------------------------------------------ permissions */

function platform() {
  return detectPlatform(navigator.userAgent, { maxTouchPoints: navigator.maxTouchPoints });
}

/** Paint the lobby notice that tells people what their media is doing. */
function paintMediaNotice() {
  const notice = $('[data-media-notice]');
  if (!notice) return;
  const blocked = mediaState !== 'granted';
  notice.hidden = !blocked;
  if (!blocked) return;

  const lines = {
    insecure: 'You can watch, listen and chat — your own voice needs https://.',
    blocked: 'Allow them in your browser settings, then reload.',
    timeout: 'The permission prompt did not answer. Try again.',
    unavailable: 'No device was found, or it is busy in another app.',
    unsupported: 'Use a current Chrome, Edge, Firefox or Safari.',
    prompt: 'Allow them so other people can hear and see you.',
    ready: 'Allow them so other people can hear and see you.',
  };
  const title = $('[data-media-notice-title]');
  const body = $('[data-media-notice-body]');
  const retry = $('[data-media-retry]');
  if (title) title.textContent = describeMediaPermission({ state: mediaState, platform: platform() }).title;
  if (body) body.textContent = lines[mediaState] || 'You can still join to chat and watch.';
  if (retry) retry.textContent = mediaState === 'blocked' || mediaState === 'timeout' ? 'Details' : 'Enable';
}

/**
 * Show the permission dialog for the current state. The dialog is the mobile
 * fix: it explains the browser's rule, gives steps that exist on that platform,
 * and its button is a real gesture, which is what Safari needs to prompt.
 * @param {{force?: boolean}} [options]
 */
function openPermissionDialog({ force = false } = {}) {
  const dialog = $('[data-permission-dialog]');
  if (!dialog) return;
  const help = describeMediaPermission({ state: mediaState, platform: platform() });
  // Nothing to announce when everything already works.
  if (!force && help.action === 'dismiss' && mediaState === 'granted') return;

  const title = $('[data-permission-title]');
  const message = $('[data-permission-message]');
  const steps = $('[data-permission-steps]');
  const action = $('[data-permission-action]');
  if (title) title.textContent = help.title;
  if (message) message.textContent = help.message;
  if (steps) {
    steps.replaceChildren();
    steps.hidden = help.steps.length === 0;
    for (const step of help.steps) steps.append(el('li', { text: step }));
  }
  if (action) {
    action.textContent = help.actionLabel;
    action.dataset.permissionAction = help.action;
    action.disabled = false;
  }
  dialog.dataset.tone = help.tone;
  if (!dialog.open) dialog.showModal();
}

async function runPermissionAction() {
  const action = $('[data-permission-action]');
  if (!action) return;
  const kind = action.dataset.permissionAction || 'request';
  if (kind === 'reload') {
    window.location.reload();
    return;
  }
  if (kind === 'dismiss') {
    $('[data-permission-dialog]')?.close();
    return;
  }
  await requestMedia({ announce: true });
}

/**
 * Ask for camera/microphone. Must be called from a user gesture on iOS, which is
 * why every caller here is a click handler.
 * @param {{announce?: boolean}} [options]
 */
async function requestMedia({ announce = false } = {}) {
  const action = $('[data-permission-action]');
  if (action) {
    action.disabled = true;
    action.textContent = 'Waiting for permission…';
  }
  const result = await media.init({ micId: settings.micId, camId: settings.camId });
  mediaState = result.ok ? 'granted' : permissionStateFromError(result.code);

  if (result.ok) {
    const dialog = $('[data-permission-dialog]');
    if (dialog?.open) dialog.close();
    if (announce) {
      toast(
        media.hasAudio
          ? 'Camera and microphone are on.'
          : 'Camera and microphone connected.',
        'success',
      );
    }
  } else {
    if (result.error) toast(result.error, 'error');
    openPermissionDialog({ force: true });
  }

  settings = saveSettings({ micId: media.micId, camId: media.camId });
  paintMediaNotice();
  paintDevices();
  paintPreview();
  if (joined) renderSelf();
  if (joined && mesh && result.ok) {
    // The microphone may have arrived after the call was answered; without this
    // the other side would never hear this person.
    mesh.syncOutgoing();
  }
  return result;
}

/* ---------------------------------------------------------------------- sound */

function paintSoundPrompt() {
  const prompt = $('[data-sound-prompt]');
  if (!prompt) return;
  // Base the control on what is actually happening, not on a one-off event:
  // a remote tile that exists but is not playing means the phone cannot hear it.
  const report = tiles?.playbackReport() ?? { total: 0, blocked: false };
  const blocked = soundBlocked || report.blocked;
  prompt.hidden = !joined || !blocked || report.total === 0;
}

/**
 * Mobile browsers block unmuted audio until the page has a real gesture, and a
 * later participant can be blocked all over again — so this is a button people
 * can actually press, and it is re-offered whenever a stream stalls.
 */
async function enableSound() {
  const played = (await tiles?.resumePlayback()) !== false;
  const report = tiles?.playbackReport() ?? { blocked: false };
  soundBlocked = !played || report.blocked;
  paintSoundPrompt();
  if (!soundBlocked) toast('Sound is on.', 'success');
}

function handlePlaybackBlocked() {
  soundBlocked = true;
  paintSoundPrompt();
  toast('Tap “Tap to hear the meeting” to allow sound.', 'info');
  // A tap anywhere is still a gesture, so try it there too.
  document.addEventListener('pointerdown', () => { enableSound(); }, { once: true });
}

function onMeshError(error) {
  const message = error?.message || 'The meeting had a connection problem.';
  if (error?.code === 'unavailable-id') {
    // This happens when a link carrying `host=1` is opened on a second device —
    // the address bar of the original host is the most copyable thing in the app.
    // The code is already owned, so the honest move is to join it as a guest
    // rather than make the person decode a modal and press Rejoin.
    const url = new URL(window.location.href);
    if (url.searchParams.get('host') === '1') {
      url.searchParams.delete('host');
      // They already pressed Join once; come back in and finish the job.
      url.searchParams.set('autostart', '1');
      toast('That room is already open, so you are joining as a guest.', 'info');
      window.location.replace(url.toString());
      return;
    }
    retryAsGuest = true;
    leaving = true;
    mesh?.destroy();
    media.destroy();
    showEnded({
      title: 'That room is already open',
      text: 'Another tab is hosting this code. Join as a guest instead, or start a new meeting.',
      rejoin: true,
    });
    return;
  }
  if (error?.code === 'peer-unavailable') {
    leaving = true;
    mesh?.destroy();
    media.destroy();
    showEnded({
      title: 'No meeting found',
      text: message,
      rejoin: true,
    });
    return;
  }
  if (error?.fatal) {
    leaving = true;
    mesh?.destroy();
    media.destroy();
    showEnded({ title: 'Connection lost', text: message, rejoin: true });
    return;
  }
  toast(message, 'error');
}

function onHostEnded() {
  leaving = true;
  mesh?.destroy();
  media.destroy();
  stopTimer();
  showEnded({
    title: 'The host ended the meeting',
    text: 'The room is closed. Your media devices were released.',
    rejoin: false,
  });
}

function leaveMeeting({ hostEnd = false } = {}) {
  if (leaving) return;

  if (isHost && !hostEnd) {
    const others = mesh ? mesh.getPeers().length : 0;
    if (others > 0 && !window.confirm('Leave and end the meeting for everyone?')) return;
    hostEnd = true;
  }

  leaving = true;
  stopTimer();
  const activeMesh = mesh;
  mesh = null;
  activeMesh?.destroy(hostEnd ? 'host-end' : 'leave');
  media.destroy();
  tiles?.destroy();
  sounds.leave();

  showEnded({
    title: hostEnd ? 'You ended the meeting' : 'You left the meeting',
    text: hostEnd
      ? 'Everyone was disconnected. Your camera and microphone are now off.'
      : 'Thanks for meeting on OpenMeet. Your media devices were released.',
    rejoin: false,
  });
}

/* -------------------------------------------------------------------- bindings */

function wireMesh(instance) {
  instance.on('peer', () => {
    // The host arriving is what makes a guest's room real.
    if (!isHost && hostConnected()) hideConnecting();
    if (joined && hostConnected()) hideConnecting();
    syncPeers();
  });
  instance.on('roster', () => syncPeers());
  instance.on('stream', () => syncPeers());
  instance.on('left', (payload) => {
    knownPeers.delete(payload.id);
    tiles?.removePeer(payload.id);
    syncPeers();
    if (payload.host && !isHost) {
      // A guest keeps the room alive either way; only the wording changes.
      if (instance.isRetryingHost) toast('Host connection lost. Reconnecting…', 'info');
      else toast('The host left. You can keep talking with everyone still here.', 'info');
    } else {
      addSystemMessage(`${payload.name || 'Someone'} left the meeting`);
      sounds.leave();
    }
  });
  instance.on('chat', onChatMessage);
  instance.on('reaction', (payload) => {
    showReaction(payload.emoji, payload.name);
    sounds.reaction();
  });
  instance.on('lower-hands', () => {
    handRaised = false;
    instance.clearHands();
    paintHand();
    syncPeers();
  });
  instance.on('ended', onHostEnded);
  instance.on('error', onMeshError);
  instance.on('status', (payload) => {
    toast(payload.message, 'info');
    // Waiting for a host that has not pressed "Join now" is a state, not an
    // error: keep it on screen until the room is actually live.
    if (payload.waiting || !hostConnected()) {
      showConnecting(payload.waiting ? 'Waiting for the host' : 'Connecting…', payload.message);
    }
  });
}

function bindLobby() {
  $('[data-lobby-mic]')?.addEventListener('click', toggleMic);
  $('[data-lobby-cam]')?.addEventListener('click', toggleCam);
  $('[data-lobby-mirror]')?.addEventListener('click', toggleMirror);
  $('[data-join-now]')?.addEventListener('click', joinMeeting);
  $('[data-media-retry]')?.addEventListener('click', () => openPermissionDialog({ force: true }));
  $('[data-permission-action]')?.addEventListener('click', runPermissionAction);
  for (const node of $$('[data-close-permission], [data-permission-skip]')) {
    node.addEventListener('click', () => $('[data-permission-dialog]')?.close());
  }
  $('[data-sound-prompt]')?.addEventListener('click', enableSound);
  $('[data-name-input]')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      joinMeeting();
    }
  });
  $('[data-mic-select]')?.addEventListener('change', (event) => {
    switchDevice('audio', event.target.value);
  });
  $('[data-cam-select]')?.addEventListener('change', (event) => {
    switchDevice('video', event.target.value);
  });
}

function bindDock() {
  $('[data-mic]')?.addEventListener('click', toggleMic);
  $('[data-cam]')?.addEventListener('click', toggleCam);
  $('[data-present]')?.addEventListener('click', togglePresent);
  $('[data-hand]')?.addEventListener('click', toggleHand);
  $('[data-leave]')?.addEventListener('click', () => leaveMeeting());

  $('[data-reactions-toggle]')?.addEventListener('click', toggleReactionTray);

  for (const button of $$('[data-reaction]')) {
    button.addEventListener('click', () => {
      const emoji = button.dataset.reaction || '';
      if (mesh) mesh.sendReaction(emoji);
      showReaction(emoji, 'You');
      sounds.reaction();
      closeTray();
    });
  }

  $('[data-filters-toggle]')?.addEventListener('click', () => {
    const sheet = $('[data-filter-sheet]');
    if (!sheet) return;
    const open = sheet.hidden;
    closeTray();
    sheet.hidden = !open;
    $('[data-filters-toggle]').setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  $('[data-close-filters]')?.addEventListener('click', closeFilters);

  $('[data-lower-all]')?.addEventListener('click', () => {
    handRaised = false;
    paintHand();
    mesh?.lowerAllHands();
    syncPeers();
    toast('Lowered all hands.', 'info');
  });

  $('[data-open-chat]')?.addEventListener('click', () => {
    if (panelOpen() && panelView === 'chat') closePanel();
    else openPanel('chat');
  });
  $('[data-open-people]')?.addEventListener('click', () => {
    if (panelOpen() && panelView === 'people') closePanel();
    else openPanel('people');
  });
  $('[data-close-panel]')?.addEventListener('click', closePanel);

  for (const tab of $$('[data-tab]')) {
    tab.addEventListener('click', () => openPanel(tab.dataset.tab || 'chat'));
  }

  $('[data-chat-form]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    sendChat();
  });

  const chatInput = /** @type {HTMLTextAreaElement | null} */ ($('[data-chat-input]'));
  chatInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendChat();
    }
  });
  chatInput?.addEventListener('input', () => {
    chatInput.style.height = 'auto';
    chatInput.style.height = `${Math.min(chatInput.scrollHeight, 120)}px`;
  });
}

function bindSettings() {
  for (const node of $$('[data-open-settings]')) {
    node.addEventListener('click', openSettings);
  }
  for (const node of $$('[data-close-settings]')) {
    node.addEventListener('click', closeSettings);
  }
  $('[data-settings-mic]')?.addEventListener('change', (event) => {
    switchDevice('audio', event.target.value);
  });
  $('[data-settings-cam]')?.addEventListener('change', (event) => {
    switchDevice('video', event.target.value);
  });
  $('[data-settings-mirror]')?.addEventListener('change', (event) => {
    settings = saveSettings({ mirror: event.target.checked });
    tiles?.setMirror(settings.mirror);
    paintPreview();
  });
  $('[data-settings-sound]')?.addEventListener('change', (event) => {
    settings = saveSettings({ sound: event.target.checked });
    setSoundEnabled(settings.sound);
  });
  $('[data-settings-theme]')?.addEventListener('change', (event) => {
    settings = saveSettings({ theme: event.target.checked ? 'light' : 'dark' });
    setTheme(settings.theme);
  });
}

function bindProfile() {
  for (const node of $$('[data-open-profile]')) {
    node.addEventListener('click', () => {
      closeSettings();
      openProfileDialog();
    });
  }
  for (const node of $$('[data-close-profile]')) {
    node.addEventListener('click', closeProfileDialog);
  }
  $('[data-profile-form]')?.addEventListener('submit', saveProfileFromDialog);
  $('[data-pick-avatar]')?.addEventListener('click', () => $('[data-avatar-input]')?.click());
  $('[data-avatar-input]')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    handleAvatarFile(file);
    event.target.value = '';
  });
  $('[data-remove-avatar]')?.addEventListener('click', () => {
    pendingAvatar = '';
    paintProfiles();
  });
  $('[data-profile-dialog]')?.addEventListener('close', () => {
    pendingAvatar = null;
    paintProfiles();
  });
}

function bindCopy() {
  for (const node of $$('[data-copy-code]')) {
    node.addEventListener('click', async () => {
      const ok = await copyText(code);
      toast(ok ? 'Meeting code copied.' : 'Copy failed — select the code manually.', ok ? 'success' : 'error');
    });
  }
  for (const node of $$('[data-copy-invite]')) {
    node.addEventListener('click', async () => {
      const ok = await copyText(inviteUrl());
      toast(ok ? 'Invite link copied.' : 'Copy failed — share the meeting code instead.', ok ? 'success' : 'error');
    });
  }
  for (const node of $$('[data-code-label], [data-invite-code]')) {
    node.textContent = code || '—';
  }
}

function bindRejoin() {
  $('[data-rejoin]')?.addEventListener('click', () => {
    const url = new URL(window.location.href);
    url.searchParams.set('code', code);
    if (isHost && !retryAsGuest) url.searchParams.set('host', '1');
    else url.searchParams.delete('host');
    window.location.replace(url.toString());
  });
  // The connecting overlay can sit there while a guest waits for the host, so it
  // needs a way out that is not "close the tab".
  $('[data-cancel-connecting]')?.addEventListener('click', () => leaveMeeting({ hostEnd: false }));
}

function bindGlobal() {
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!target.closest('[data-reactions-toggle], [data-reaction-tray]')) closeTray();
    if (!target.closest('[data-filters-toggle], [data-filter-sheet]')) closeFilters();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if ($('[data-reaction-tray]')?.hidden === false) closeTray();
      if ($('[data-filter-sheet]')?.hidden === false) closeFilters();
      if (panelOpen()) closePanel();
      return;
    }
    if (!joined || isTyping() || event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key.toLowerCase()) {
      case 'm':
        event.preventDefault();
        toggleMic();
        break;
      case 'v':
        event.preventDefault();
        toggleCam();
        break;
      case 'h':
        event.preventDefault();
        toggleHand();
        break;
      case 'c':
        event.preventDefault();
        if (panelOpen() && panelView === 'chat') closePanel();
        else openPanel('chat');
        break;
      case 'p':
        event.preventDefault();
        togglePresent();
        break;
      case 'r':
        event.preventDefault();
        toggleReactionTray();
        break;
      case 'f':
        event.preventDefault();
        toggleStageFullscreen();
        break;
      default:
        break;
    }
  });

  window.addEventListener('storage', (event) => {
    // A profile edit in another tab is picked up the next time a room loads.
    // Renaming the live meeting from a background tab would be surprising.
    if (event.key && event.key.startsWith('openmeet.settings')) {
      settings = loadSettings();
      setSoundEnabled(settings.sound);
      tiles?.setMirror(settings.mirror);
    }
  });

  window.addEventListener('pagehide', () => {
    if (!leaving) {
      const activeMesh = mesh;
      mesh = null;
      activeMesh?.destroy('leave');
    }
    media.destroy();
  });
}

/* ----------------------------------------------------------------------- boot */

function boot() {
  setSoundEnabled(settings.sound);
  initTheme();
  $('[data-role-badge]').textContent = isHost ? 'Host' : 'Guest';

  for (const node of $$('[data-code-label], [data-invite-code]')) {
    node.textContent = code || '—';
  }

  if (!code) {
    showEnded({
      title: invalidCode ? 'That link is not a meeting code' : 'That link has no meeting code',
      text: invalidCode
        ? 'The code in this link does not look like abc-defg-hij, so OpenMeet did not open a room. Re-copy the code from the host, or start a new meeting.'
        : 'Check the invite link, or go home and start a new meeting.',
      rejoin: false,
    });
    return;
  }

  setFirstText($('[data-join-now]'), isHost ? 'Start meeting' : 'Join now');
  const title = $('[data-lobby-title]');
  if (title) title.textContent = isHost ? 'Start your meeting' : 'Join the meeting';
  const sub = $('[data-lobby-sub]');
  if (sub) {
    sub.textContent = isHost
      ? 'Check how you look and sound, then open the room for everyone.'
      : 'Check your camera and microphone, then step in.';
  }
  const hint = $('[data-lobby-hint]');
  if (hint) {
    hint.textContent = isHost
      ? 'You are the host. The code goes live when you press Join now — after that, anyone with it can walk in. There is no waiting room.'
      : 'The host has to be in the room before this code works. If they are not, you will wait here until they join. There is no waiting room.';
  }

  paintProfiles();
  buildFilters();
  bindLobby();
  bindDock();
  bindSettings();
  bindProfile();
  bindCopy();
  bindRejoin();
  bindGlobal();
  updatePeople();

  const chatList = $('[data-chat-list]');
  if (chatList && chatList.children.length === 0) {
    chatList.append(
      el('div', {
        class: 'chat-empty',
        text: 'No messages yet. Anything you send stays in this room and is never stored.',
      }),
    );
  }

  initLobby()
    .then(() => {
      // Return visit from the "someone else is hosting this" fallback: the person
      // already pressed Join once, so do not make them press it again.
      const auto = params.get('autostart') === '1';
      if (!auto) return;
      const clean = new URL(window.location.href);
      clean.searchParams.delete('autostart');
      window.history.replaceState(null, '', clean);
      if (profile.name) joinMeeting();
    })
    .catch((error) => {
      // Media setup must never leave the lobby on its static markup.
      console.error('OpenMeet: media setup failed', error);
      toast('Camera and microphone are unavailable. You can still join to chat and react.', 'error');
      paintDevices();
      paintPreview();
    });
}

boot();
