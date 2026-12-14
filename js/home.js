import {
  APP_VERSION,
  extractMeetingCode,
  formatCodeInput,
  generateMeetingCode,
  initialsFor,
  isValidMeetingCode,
  sanitizeName,
} from './core.js';
import { loadProfile, loadSettings, saveProfile, saveSettings } from './store.js';
import { paintAvatar, prepareAvatar } from './avatar.js';
import { initTheme } from './theme.js';
import {
  $,
  $$,
  copyText,
  setSoundEnabled,
  toast,
  trapFocus,
} from './ui.js';

let profile = loadProfile();
let settings = loadSettings();
let pendingAvatar = null;
let pendingAction = null;
let drawerOpen = false;
let removeDrawerTrap = null;
let lastFocused = null;

/* ------------------------------------------------------------------ rendering */

function paintProfile() {
  for (const node of $$('[data-profile-name]')) {
    node.textContent = profile.name || 'Set your name';
  }
  for (const node of $$('[data-profile-avatar]')) {
    paintAvatar(node, profile, initialsFor);
  }
  for (const node of $$('[data-profile-preview]')) {
    paintAvatar(node, { name: profile.name, avatar: pendingAvatar ?? profile.avatar }, initialsFor);
  }
  const input = $('[data-profile-input]');
  if (input && document.activeElement !== input) input.value = profile.name;
}

function paintPreferences() {
  const soundButton = $('[data-toggle-sound]');
  const mirrorButton = $('[data-toggle-mirror]');
  if (soundButton) soundButton.setAttribute('aria-checked', settings.sound ? 'true' : 'false');
  if (mirrorButton) mirrorButton.setAttribute('aria-checked', settings.mirror ? 'true' : 'false');
  setSoundEnabled(settings.sound);
}

/* -------------------------------------------------------------------- profile */

function openProfileDialog() {
  const dialog = $('[data-profile-dialog]');
  if (!dialog) return;
  pendingAvatar = null;
  paintProfile();
  const error = $('[data-profile-error]');
  if (error) error.textContent = '';
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => $('[data-profile-input]')?.focus(), 40);
}

function closeProfileDialog() {
  const dialog = $('[data-profile-dialog]');
  if (dialog?.open) dialog.close();
  pendingAvatar = null;
  paintProfile();
}

function requireName(action) {
  if (profile.name) {
    action();
    return;
  }
  pendingAction = action;
  openProfileDialog();
  const error = $('[data-profile-error]');
  if (error) error.textContent = 'Add a display name to continue.';
  toast('Pick a name first — it is how people will see you.', 'info');
}

async function handleAvatarFile(file) {
  const error = $('[data-profile-error]');
  if (!file) return;
  const result = await prepareAvatar(file, 192);
  if (!result.ok) {
    if (error) error.textContent = result.error;
    toast(result.error, 'error');
    return;
  }
  pendingAvatar = result.dataUrl;
  paintProfile();
  if (error) error.textContent = '';
}

function saveProfileFromDialog(event) {
  event.preventDefault();
  const input = $('[data-profile-input]');
  const error = $('[data-profile-error]');
  const name = sanitizeName(input?.value);
  if (!name) {
    if (error) error.textContent = 'A name is required in every meeting.';
    input?.focus();
    return;
  }

  profile = saveProfile({
    name,
    avatar: pendingAvatar === null ? profile.avatar : pendingAvatar,
  });
  pendingAvatar = null;
  paintProfile();
  closeProfileDialog();
  toast('Profile saved for this browser.', 'success');

  if (pendingAction) {
    const action = pendingAction;
    pendingAction = null;
    action();
  }
}

/* --------------------------------------------------------------------- drawer */

function openDrawer() {
  const drawer = $('[data-drawer]');
  const panel = $('.drawer__panel');
  if (!drawer || drawerOpen) return;
  lastFocused = document.activeElement;
  drawer.hidden = false;
  drawerOpen = true;
  document.body.classList.add('is-locked');
  window.requestAnimationFrame(() => drawer.classList.add('is-open'));
  $('[data-open-menu]')?.setAttribute('aria-expanded', 'true');
  removeDrawerTrap = trapFocus(panel);
  document.addEventListener('keydown', removeDrawerTrap);
  window.setTimeout(() => panel?.focus(), 60);
}

function closeDrawer() {
  const drawer = $('[data-drawer]');
  if (!drawer || !drawerOpen) return;
  drawerOpen = false;
  drawer.classList.remove('is-open');
  document.body.classList.remove('is-locked');
  $('[data-open-menu]')?.setAttribute('aria-expanded', 'false');
  if (removeDrawerTrap) {
    document.removeEventListener('keydown', removeDrawerTrap);
    removeDrawerTrap = null;
  }
  window.setTimeout(() => {
    if (!drawerOpen) drawer.hidden = true;
  }, 360);
  lastFocused?.focus?.();
}

/* ------------------------------------------------------------------- meetings */

function goToMeeting(code, host) {
  if (!isValidMeetingCode(code)) {
    toast('That meeting code is not valid.', 'error');
    return;
  }
  const params = new URLSearchParams({ code });
  if (host) params.set('host', '1');
  window.location.href = `meeting.html?${params.toString()}`;
}

function createMeeting() {
  requireName(() => {
    let code = generateMeetingCode();
    // A fresh code is effectively impossible to collide with; retry locally for safety.
    for (let attempt = 0; attempt < 3 && !isValidMeetingCode(code); attempt += 1) {
      code = generateMeetingCode();
    }
    goToMeeting(code, true);
  });
}

function joinMeeting() {
  const input = $('#joinCode');
  const error = $('[data-join-error]');
  const code = extractMeetingCode(input?.value);
  if (!code) {
    if (error) error.textContent = 'Enter a code like abc-defg-hij, or paste the invite link.';
    input?.focus();
    return;
  }
  if (error) error.textContent = '';
  requireName(() => goToMeeting(code, false));
}

function formatCodeField(field) {
  const { value } = formatCodeInput(field.value);
  if (field.value !== value) field.value = value;
}

/* ------------------------------------------------------------------- bindings */

function bindProfile() {
  for (const node of $$('[data-open-profile]')) {
    node.addEventListener('click', () => {
      closeDrawer();
      openProfileDialog();
    });
  }
  for (const node of $$('[data-close-profile]')) {
    node.addEventListener('click', closeProfileDialog);
  }

  $('[data-profile-form]')?.addEventListener('submit', saveProfileFromDialog);

  $('[data-pick-avatar]')?.addEventListener('click', () => {
    $('[data-avatar-input]')?.click();
  });

  $('[data-avatar-input]')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    handleAvatarFile(file);
    event.target.value = '';
  });

  $('[data-remove-avatar]')?.addEventListener('click', () => {
    pendingAvatar = '';
    paintProfile();
  });

  const dialog = $('[data-profile-dialog]');
  dialog?.addEventListener('close', () => {
    pendingAvatar = null;
    paintProfile();
  });
}

function bindMenu() {
  $('[data-open-menu]')?.addEventListener('click', openDrawer);
  for (const node of $$('[data-close-menu]')) {
    node.addEventListener('click', closeDrawer);
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drawerOpen) closeDrawer();
  });

  for (const node of $$('[data-toggle-sound]')) {
    node.addEventListener('click', () => {
      settings = saveSettings({ sound: !settings.sound });
      paintPreferences();
      toast(settings.sound ? 'Sounds on' : 'Sounds off', 'info');
    });
  }

  for (const node of $$('[data-toggle-mirror]')) {
    node.addEventListener('click', () => {
      settings = saveSettings({ mirror: !settings.mirror });
      paintPreferences();
      toast(settings.mirror ? 'Self-view mirrored' : 'Self-view unmirrored', 'info');
    });
  }

  $('[data-show-about]')?.addEventListener('click', () => {
    closeDrawer();
    $('[data-about-dialog]')?.showModal();
  });
  $('[data-close-about]')?.addEventListener('click', () => $('[data-about-dialog]')?.close());

  const drawer = $('[data-drawer]');
  drawer?.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.matches('.drawer__scrim')) closeDrawer();
  });
}

function bindMeetingActions() {
  for (const node of $$('[data-create-meeting]')) {
    node.addEventListener('click', createMeeting);
  }

  $('[data-join-form]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    joinMeeting();
  });

  const codeInput = $('#joinCode');
  codeInput?.addEventListener('input', () => formatCodeField(codeInput));
  codeInput?.addEventListener('blur', () => formatCodeField(codeInput));
  codeInput?.addEventListener('paste', (event) => {
    const text = event.clipboardData?.getData('text') || '';
    const code = extractMeetingCode(text);
    if (!code) return;
    event.preventDefault();
    codeInput.value = code;
  });
}

function prefillFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('join') || params.get('code') || '';
  const code = extractMeetingCode(raw);
  if (!code) return;
  const input = $('#joinCode');
  if (input) input.value = code;
}

function maybeAutoStart() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('new') !== '1') return;
  // A PWA shortcut that also carries a code or link belongs to that meeting.
  if (params.get('code') || params.get('join')) return;

  // …and if the person starts typing or tapping in the join card, they are
  // joining, not creating: never yank them into a new room.
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };
  const input = $('#joinCode');
  input?.addEventListener('input', cancel, { once: true });
  $('[data-join-form]')?.addEventListener('pointerdown', cancel, { once: true });

  window.setTimeout(() => {
    if (!cancelled) createMeeting();
  }, 320);
}

function bindStatic() {
  for (const node of $$('[data-year]')) node.textContent = String(new Date().getFullYear());
  for (const node of $$('[data-version]')) node.textContent = APP_VERSION;
}

/* -------------------------------------------------------------- faq + contact */

/** Fade sections in as they scroll into view; never hide them permanently. */
function bindReveals() {
  const targets = $$('.reveal');
  if (targets.length === 0) return;

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  if (reduced || typeof IntersectionObserver !== 'function') {
    for (const node of targets) node.classList.add('is-visible');
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
  );

  for (const node of targets) observer.observe(node);
}

function bindContact() {
  const button = $('[data-copy-contact]');
  const link = $('[data-contact-mail]');
  if (!button || !link) return;
  const address = link.textContent.trim();
  button.addEventListener('click', async () => {
    const ok = await copyText(address);
    toast(ok ? 'Email address copied.' : `Copy failed — the address is ${address}`, ok ? 'success' : 'error');
  });
}

/* ---------------------------------------------------------------------- start */

initTheme();
paintProfile();
paintPreferences();
bindProfile();
bindMenu();
bindMeetingActions();
bindStatic();
bindReveals();
bindContact();
prefillFromUrl();
maybeAutoStart();

// Keep multiple tabs consistent when the profile changes elsewhere.
window.addEventListener('storage', (event) => {
  if (event.key && event.key.startsWith('openmeet.profile')) {
    profile = loadProfile();
    paintProfile();
  }
  if (event.key && event.key.startsWith('openmeet.settings')) {
    settings = loadSettings();
    paintPreferences();
  }
});

// Expose a tiny hook for pwa.js so the install row can report state without
// duplicating storage logic.
window.OpenMeetHome = {
  getProfile: () => ({ ...profile }),
  openProfile: openProfileDialog,
};
