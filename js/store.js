import { isSafeAvatarDataUrl, isTheme, sanitizeName } from './core.js';

const PROFILE_KEY = 'openmeet.profile.v1';
const SETTINGS_KEY = 'openmeet.settings.v1';

export const DEFAULT_PROFILE = Object.freeze({ name: '', avatar: '' });

export const DEFAULT_SETTINGS = Object.freeze({
  micId: '',
  camId: '',
  mirror: true,
  sound: true,
  filter: 'none',
  /** '' means "follow the operating system" until the person picks a theme. */
  theme: '',
});

let memoryProfile = { ...DEFAULT_PROFILE };
let memorySettings = { ...DEFAULT_SETTINGS };

function getStore() {
  try {
    const store = window.localStorage;
    const probe = '__openmeet_probe__';
    store.setItem(probe, '1');
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}

const store = getStore();

function readJson(key) {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the saved profile, sanitizing every field on the way out.
 * @returns {{name: string, avatar: string}}
 */
export function loadProfile() {
  const raw = readJson(PROFILE_KEY) ?? memoryProfile;
  const name = sanitizeName(raw?.name);
  const avatar = isSafeAvatarDataUrl(raw?.avatar) ? raw.avatar : '';
  memoryProfile = { name, avatar };
  return { ...memoryProfile };
}

/**
 * Persist a profile. Invalid values are dropped instead of stored.
 * @param {{name?: string, avatar?: string}} next
 * @returns {{name: string, avatar: string}}
 */
export function saveProfile(next) {
  const name = sanitizeName(next?.name);
  const avatar = isSafeAvatarDataUrl(next?.avatar) ? next.avatar : '';
  memoryProfile = { name, avatar };
  writeJson(PROFILE_KEY, memoryProfile);
  return { ...memoryProfile };
}

/**
 * Settings are preferences, not secrets: clamp/drop anything unrecognized.
 * @returns {{micId: string, camId: string, mirror: boolean, sound: boolean, filter: string, theme: 'dark' | 'light' | ''}}
 */
export function loadSettings() {
  const raw = readJson(SETTINGS_KEY) ?? memorySettings;
  const settings = {
    micId: typeof raw?.micId === 'string' ? raw.micId.slice(0, 200) : '',
    camId: typeof raw?.camId === 'string' ? raw.camId.slice(0, 200) : '',
    mirror: raw?.mirror !== false,
    sound: raw?.sound !== false,
    filter: typeof raw?.filter === 'string' ? raw.filter.slice(0, 40) : 'none',
    theme: isTheme(raw?.theme) ? raw.theme : '',
  };
  memorySettings = settings;
  return { ...settings };
}

/**
 * @param {Partial<typeof DEFAULT_SETTINGS>} patch
 * @returns {{micId: string, camId: string, mirror: boolean, sound: boolean, filter: string, theme: 'dark' | 'light' | ''}}
 */
export function saveSettings(patch) {
  const merged = { ...loadSettings(), ...patch };
  const settings = {
    micId: typeof merged.micId === 'string' ? merged.micId.slice(0, 200) : '',
    camId: typeof merged.camId === 'string' ? merged.camId.slice(0, 200) : '',
    mirror: merged.mirror !== false,
    sound: merged.sound !== false,
    filter: typeof merged.filter === 'string' ? merged.filter.slice(0, 40) : 'none',
    theme: isTheme(merged.theme) ? merged.theme : '',
  };
  memorySettings = settings;
  writeJson(SETTINGS_KEY, settings);
  return { ...settings };
}

/** Storage is optional; expose whether persistence is actually available. */
export function isPersistenceAvailable() {
  return Boolean(store);
}
