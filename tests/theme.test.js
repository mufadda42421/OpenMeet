import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import { THEMES, isTheme, resolveTheme, themeColorFor } from '../js/core.js';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../js/store.js';
import { applyTheme, currentTheme, initTheme, setTheme } from '../js/theme.js';

/**
 * Two themes ship with OpenMeet: dark (black and grey) and light (white and
 * yellow). A new visitor follows the operating system until they pick one, and
 * the choice is remembered per browser. These tests pin the resolution rules.
 */

const realDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const realWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

/** A stand-in for a `[data-theme-toggle]` button that records what it is told. */
function fakeButton() {
  const listeners = [];
  const label = { textContent: '' };
  return {
    attrs: {},
    dataset: {},
    listeners,
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    getAttribute(name) {
      return this.attrs[name];
    },
    querySelector(selector) {
      return selector === '[data-theme-label]' ? label : null;
    },
    addEventListener(event, handler) {
      if (event === 'click') listeners.push(handler);
    },
    click() {
      for (const handler of [...listeners]) handler();
    },
    label,
  };
}

function stubDom({ theme = '', prefersLight = false } = {}) {
  const meta = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value; }, getAttribute(name) { return this.attrs[name]; } };
  const toggle = fakeButton();
  const row = fakeButton();
  const mediaListeners = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      documentElement: { dataset: theme ? { theme } : {} },
      querySelectorAll: (selector) => {
        const nodes = [];
        if (selector.includes('theme-color')) nodes.push(meta);
        if (selector.includes('theme-toggle')) nodes.push(toggle);
        if (selector.includes('theme-row')) nodes.push(row);
        return nodes;
      },
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      localStorage: {
        store: new Map(),
        getItem(key) {
          return this.store.has(key) ? this.store.get(key) : null;
        },
        setItem(key, value) {
          this.store.set(key, String(value));
        },
        removeItem(key) {
          this.store.delete(key);
        },
      },
      matchMedia: () => ({
        matches: prefersLight,
        addEventListener: (event, handler) => {
          if (event === 'change') mediaListeners.push(handler);
        },
        removeEventListener: () => {},
      }),
    },
  });
  return { meta, toggle, row, mediaListeners };
}

beforeEach(() => {
  stubDom();
  // store.js keeps its last value in memory, so start every test from defaults.
  saveSettings({ ...DEFAULT_SETTINGS });
});

after(() => {
  if (realDocument) Object.defineProperty(globalThis, 'document', realDocument);
  if (realWindow) Object.defineProperty(globalThis, 'window', realWindow);
});

describe('theme names', () => {
  it('ships exactly two themes: dark and light', () => {
    assert.deepEqual([...THEMES], ['dark', 'light']);
  });

  it('accepts only the two theme names', () => {
    assert.equal(isTheme('dark'), true);
    assert.equal(isTheme('light'), true);
    for (const value of ['Dark', 'LIGHT', 'system', '', null, undefined, 1, {}, ['dark']]) {
      assert.equal(isTheme(value), false, `${JSON.stringify(value)} must not be a theme`);
    }
  });
});

describe('resolveTheme', () => {
  it('honours an explicit choice', () => {
    assert.equal(resolveTheme('dark', true), 'dark');
    assert.equal(resolveTheme('light', false), 'light');
  });

  it('follows the operating system when nobody has chosen', () => {
    assert.equal(resolveTheme('', true), 'light');
    assert.equal(resolveTheme('', false), 'dark');
    assert.equal(resolveTheme(undefined, true), 'light');
    assert.equal(resolveTheme('nonsense', true), 'light');
    assert.equal(resolveTheme('nonsense', false), 'dark');
  });
});

describe('themeColorFor', () => {
  it('gives the browser chrome a colour that matches the theme', () => {
    assert.equal(themeColorFor('dark'), '#08090b');
    assert.equal(themeColorFor('light'), '#ffffff');
    assert.equal(themeColorFor('anything else'), '#08090b');
  });
});

describe('settings store', () => {
  it('defaults to following the system', () => {
    assert.equal(DEFAULT_SETTINGS.theme, '');
    assert.equal(loadSettings().theme, '');
  });

  it('remembers an explicit theme choice', () => {
    saveSettings({ theme: 'light' });
    assert.equal(loadSettings().theme, 'light');
    assert.equal(saveSettings({}).theme, 'light', 'unrelated saves keep the choice');
    saveSettings({ theme: 'dark' });
    assert.equal(loadSettings().theme, 'dark');
  });

  it('drops a theme that is not one of the two', () => {
    saveSettings({ theme: 'purple' });
    assert.equal(loadSettings().theme, '');
    saveSettings({ theme: 42 });
    assert.equal(loadSettings().theme, '');
    saveSettings({ theme: null });
    assert.equal(loadSettings().theme, '');
  });
});

describe('applying a theme', () => {
  it('writes the theme to the document element', () => {
    assert.equal(applyTheme('light'), 'light');
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(currentTheme(), 'light');
    assert.equal(applyTheme('dark'), 'dark');
    assert.equal(currentTheme(), 'dark');
  });

  it('falls back to dark for a value that is not a theme', () => {
    assert.equal(applyTheme('chartreuse'), 'dark');
  });

  it('updates the browser chrome colour and every toggle', () => {
    const dom = stubDom();
    applyTheme('light');

    assert.equal(dom.meta.attrs.content, '#ffffff');
    assert.equal(dom.toggle.attrs['aria-pressed'], 'true');
    assert.equal(dom.toggle.attrs['aria-label'], 'Switch to dark theme');
    assert.equal(dom.toggle.dataset.themeCurrent, 'light');
    assert.equal(dom.toggle.label.textContent, 'Light theme');
    assert.equal(dom.row.attrs['aria-checked'], 'true');

    applyTheme('dark');
    assert.equal(dom.meta.attrs.content, '#08090b');
    assert.equal(dom.toggle.attrs['aria-pressed'], 'false');
    assert.equal(dom.toggle.label.textContent, 'Dark theme');
    assert.equal(dom.row.attrs['aria-checked'], 'false');
  });

  it('persists the choice made through the toggle', () => {
    setTheme('light');
    assert.equal(loadSettings().theme, 'light');
    assert.equal(document.documentElement.dataset.theme, 'light');
  });
});

describe('initTheme', () => {
  it('applies a stored choice instead of the system preference', () => {
    stubDom({ prefersLight: false });
    saveSettings({ theme: 'light' });
    initTheme();
    assert.equal(document.documentElement.dataset.theme, 'light');
  });

  it('follows the system while nobody has chosen', () => {
    stubDom({ prefersLight: true });
    initTheme();
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(loadSettings().theme, '', 'following the system is not a stored choice');
  });

  it('flips theme when a toggle is pressed, and remembers it', () => {
    const dom = stubDom({ prefersLight: false });
    initTheme();
    assert.equal(document.documentElement.dataset.theme, 'dark');

    dom.toggle.click();
    assert.equal(document.documentElement.dataset.theme, 'light');
    assert.equal(loadSettings().theme, 'light');

    dom.row.click();
    assert.equal(document.documentElement.dataset.theme, 'dark');
    assert.equal(loadSettings().theme, 'dark');
  });

  it('re-follows the system on a change, unless a choice was made', () => {
    const dom = stubDom({ prefersLight: false });
    initTheme();
    assert.equal(dom.mediaListeners.length, 1, 'the system preference is watched');

    globalThis.window.matchMedia = () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    dom.mediaListeners[0]();
    assert.equal(document.documentElement.dataset.theme, 'light');

    // Once a person chooses, a later system change no longer wins.
    setTheme('dark');
    dom.mediaListeners[0]();
    assert.equal(document.documentElement.dataset.theme, 'dark', 'an explicit choice outranks the system');
  });
});
