/**
 * OpenMeet core — pure, browser- and Node-safe logic.
 * Everything here is deterministic and unit tested; DOM/WebRTC lives elsewhere.
 */

export const APP_NAME = 'OpenMeet';
export const APP_VERSION = '1.0.0';

export const MAX_NAME_LENGTH = 40;
export const MAX_CHAT_LENGTH = 1200;
export const MAX_AVATAR_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_AVATAR_DATA_URL = 256 * 1024;
export const MAX_SIGNAL_BYTES = 512 * 1024;

export const AVATAR_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);

/**
 * The two themes. Dark is black and grey, light is white and yellow; there is no
 * third option and no purple anywhere in the palette.
 */
export const THEMES = Object.freeze(['dark', 'light']);

/** Browser chrome colours, matching `--bg` in each theme. */
export const THEME_COLORS = Object.freeze({ dark: '#08090b', light: '#ffffff' });

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isTheme(value) {
  return typeof value === 'string' && THEMES.includes(value);
}

/**
 * Pick the theme to show: an explicit choice wins, otherwise follow the system.
 * @param {unknown} stored a saved theme name, or '' when nobody has chosen
 * @param {boolean} [prefersLight] the operating system's preference
 * @returns {'dark' | 'light'}
 */
export function resolveTheme(stored, prefersLight) {
  if (isTheme(stored)) return stored;
  return prefersLight === true ? 'light' : 'dark';
}

/**
 * @param {unknown} theme
 * @returns {string} the `theme-color` value for that theme
 */
export function themeColorFor(theme) {
  return isTheme(theme) ? THEME_COLORS[theme] : THEME_COLORS.dark;
}

const CODE_LETTERS = 'abcdefghijklmnopqrstuvwxyz';
const CODE_LENGTH = 10;
const AVATAR_DATA_URL_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

function formatCodeLetters(letters) {
  return `${letters.slice(0, 3)}-${letters.slice(3, 7)}-${letters.slice(7, 10)}`;
}

/**
 * Generate a Meet-style 3-4-3 code. `random` is injectable for tests.
 * @param {() => number} [random]
 * @returns {string}
 */
export function generateMeetingCode(random = Math.random) {
  let letters = '';
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    const sample = typeof random === 'function' ? Number(random()) : 0;
    const clamped = Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0;
    const letterIndex = Math.min(
      CODE_LETTERS.length - 1,
      Math.floor(clamped * CODE_LETTERS.length),
    );
    letters += CODE_LETTERS[letterIndex];
  }
  return formatCodeLetters(letters);
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidMeetingCode(value) {
  return typeof value === 'string' && /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(value);
}

/**
 * Turn a typed code, a dashed code, or an invite URL into a normalized code.
 * @param {unknown} input
 * @returns {string}
 */
export function extractMeetingCode(input) {
  if (typeof input !== 'string') return '';
  let candidate = input.trim();
  if (!candidate) return '';

  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).searchParams.get('code') || '';
    } catch {
      return '';
    }
  } else {
    const queryMatch = candidate.match(/[?&]code=([^&#\s]+)/i);
    if (queryMatch) candidate = queryMatch[1];
  }

  const letters = candidate.toLowerCase().replace(/[^a-z]/g, '');
  if (letters.length !== CODE_LENGTH) return '';
  return formatCodeLetters(letters);
}

/**
 * Deterministic host peer ID for a meeting code.
 * @param {unknown} code
 * @returns {string} empty string when the code is invalid
 */
export function hostPeerId(code) {
  const normalized = isValidMeetingCode(code) ? code : extractMeetingCode(code);
  return normalized ? `openmeet-${normalized}` : '';
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeName(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

/**
 * @param {unknown} name
 * @returns {string}
 */
export function initialsFor(name) {
  const clean = sanitizeName(name);
  if (!clean) return '?';
  const parts = clean.split(' ').filter(Boolean);
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  }
  const first = Array.from(parts[0])[0] || '';
  const last = Array.from(parts[parts.length - 1])[0] || '';
  return `${first}${last}`.toUpperCase();
}

/**
 * @param {unknown} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  }
  return `${minutes}:${ss}`;
}

export const FILTERS = Object.freeze(
  [
    { id: 'none', label: 'Normal', css: 'none' },
    { id: 'warm', label: 'Golden', css: 'sepia(0.25) saturate(1.25) hue-rotate(-10deg) brightness(1.05)' },
    { id: 'cool', label: 'Arctic', css: 'saturate(1.1) hue-rotate(12deg) brightness(1.02)' },
    { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.15)' },
    { id: 'vivid', label: 'Vivid', css: 'saturate(1.6) contrast(1.1)' },
    { id: 'fade', label: 'Fade', css: 'contrast(0.85) saturate(0.75) brightness(1.1)' },
    { id: 'dream', label: 'Dream', css: 'blur(0.5px) saturate(1.15) brightness(1.08)' },
  ].map((filter) => Object.freeze(filter)),
);

/**
 * @param {unknown} id
 * @returns {string}
 */
export function filterCss(id) {
  const match = FILTERS.find((filter) => filter.id === id);
  return match ? match.css : 'none';
}

export const REACTIONS = Object.freeze(
  [
    { emoji: '👍', label: 'Thumbs up' },
    { emoji: '❤️', label: 'Love' },
    { emoji: '😂', label: 'Laugh' },
    { emoji: '🎉', label: 'Celebrate' },
    { emoji: '👏', label: 'Applause' },
    { emoji: '😮', label: 'Wow' },
    { emoji: '🔥', label: 'Fire' },
    { emoji: '😢', label: 'Sad' },
  ].map((reaction) => Object.freeze(reaction)),
);

/**
 * @param {unknown} emoji
 * @returns {boolean}
 */
export function isAllowedReaction(emoji) {
  return typeof emoji === 'string' && REACTIONS.some((reaction) => reaction.emoji === emoji);
}

/**
 * @param {{type?: string, size?: number} | null} file
 * @returns {{ok: boolean, error: string}}
 */
export function validateAvatarFile(file) {
  if (!file || typeof file !== 'object') {
    return { ok: false, error: 'Choose a PNG, JPEG, or WebP image.' };
  }
  const type = typeof file.type === 'string' ? file.type.toLowerCase() : '';
  const size = Number(file.size);
  if (!AVATAR_TYPES.includes(type)) {
    return { ok: false, error: 'Use a PNG, JPEG, or WebP image.' };
  }
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: 'That image could not be read.' };
  }
  if (size > MAX_AVATAR_FILE_BYTES) {
    return { ok: false, error: 'Image is too large. Pick one under 8 MB.' };
  }
  return { ok: true, error: '' };
}

/**
 * @param {unknown} width
 * @param {unknown} height
 * @param {number} [maxSize]
 * @returns {{width: number, height: number}}
 */
export function fitDimensions(width, height, maxSize = 192) {
  const w = Number(width);
  const h = Number(height);
  const max = Number(maxSize);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { width: 0, height: 0 };
  }
  if (!Number.isFinite(max) || max <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeChatText(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CHAT_LENGTH)
    .trim();
}

/**
 * Build a clean invite URL. Host mode is intentionally dropped.
 * @param {string} baseHref
 * @param {string} code
 * @returns {string}
 */
export function meetingLink(baseHref, code) {
  const normalized = isValidMeetingCode(code) ? code : extractMeetingCode(code);
  if (!normalized) return '';
  try {
    const url = new URL(baseHref);
    url.hash = '';
    url.search = '';
    url.searchParams.set('code', normalized);
    return url.toString();
  } catch {
    return '';
  }
}

/**
 * Only allow locally generated raster avatars (no SVG, no javascript:).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSafeAvatarDataUrl(value) {
  return (
    typeof value === 'string' &&
    value.length <= MAX_AVATAR_DATA_URL &&
    AVATAR_DATA_URL_PATTERN.test(value)
  );
}

/**
 * @param {unknown} raw
 * @returns {Record<string, unknown> | null}
 */
export function parseSignal(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_SIGNAL_BYTES) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}
