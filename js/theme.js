import { isTheme, resolveTheme, themeColorFor } from './core.js';
import { loadSettings, saveSettings } from './store.js';

/**
 * Dark and light themes.
 *
 * Dark is black and grey, light is white and yellow. A first-time visitor
 * follows their operating system; the moment they use a toggle the choice is
 * remembered. The applied theme lives on `<html data-theme="…">`, which is all
 * the stylesheet needs — see the token blocks in css/base.css.
 *
 * The attribute is also set by a tiny inline script in each page's <head> so the
 * first paint already matches; this module takes over from there.
 */

const PREFERS_LIGHT_QUERY = '(prefers-color-scheme: light)';

function prefersLight() {
  return window.matchMedia?.(PREFERS_LIGHT_QUERY).matches === true;
}

/**
 * Paint the theme and keep every toggle in the page honest about it.
 * @param {unknown} theme
 * @returns {'dark' | 'light'} the theme that was applied
 */
export function applyTheme(theme) {
  const next = resolveTheme(theme, false);
  document.documentElement.dataset.theme = next;

  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.setAttribute('content', themeColorFor(next));
  }

  for (const button of document.querySelectorAll('[data-theme-toggle]')) {
    const isLight = next === 'light';
    button.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    button.setAttribute('aria-label', isLight ? 'Switch to dark theme' : 'Switch to light theme');
    button.dataset.themeCurrent = next;
    const label = button.querySelector('[data-theme-label]');
    if (label) label.textContent = isLight ? 'Light theme' : 'Dark theme';
  }

  for (const node of document.querySelectorAll('[data-theme-row]')) {
    node.setAttribute('aria-checked', next === 'light' ? 'true' : 'false');
  }

  return next;
}

/** @returns {'dark' | 'light'} the theme on screen right now */
export function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/**
 * Store an explicit choice and show it.
 * @param {'dark' | 'light' | ''} theme '' returns to following the system
 * @returns {'dark' | 'light'}
 */
export function setTheme(theme) {
  saveSettings({ theme: isTheme(theme) ? theme : '' });
  return applyTheme(resolveTheme(theme, prefersLight()));
}

/** Flip to the other theme and remember it. */
export function toggleTheme() {
  return setTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

/** Apply the stored/system theme and wire every toggle on the page. */
export function initTheme() {
  applyTheme(resolveTheme(loadSettings().theme, prefersLight()));

  for (const button of document.querySelectorAll('[data-theme-toggle], [data-theme-row]')) {
    button.addEventListener('click', () => toggleTheme());
  }

  // Follow the system live, but only while the person has not chosen.
  const media = window.matchMedia?.(PREFERS_LIGHT_QUERY);
  media?.addEventListener?.('change', () => {
    if (isTheme(loadSettings().theme)) return;
    applyTheme(resolveTheme('', prefersLight()));
  });
}
