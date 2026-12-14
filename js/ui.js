/** Small DOM/graphics helpers shared by the home page and the meeting room. */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/**
 * Create an element without ever parsing HTML strings.
 * @param {string} tag
 * @param {Record<string, unknown>} [props]
 * @param {Array<Node | string | null | undefined>} [children]
 * @returns {HTMLElement}
 */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value' || key === 'checked' || key === 'disabled') {
      node[key] = value;
    } else {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** @param {Element | null | undefined} node @param {boolean} hidden */
export function setHidden(node, hidden) {
  if (node) node.hidden = Boolean(hidden);
}

/** @param {HTMLElement | null | undefined} button @param {boolean} pressed */
export function setPressed(button, pressed) {
  if (button) button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
}

/** Replace an icon reference inside a button. @param {Element | null} scope @param {string} name */
export function setIcon(scope, name) {
  const use = scope?.querySelector('use');
  if (use) use.setAttribute('href', `icons/sprite.svg#${name}`);
}

/** Create an inline SVG that references a sprite symbol. @param {string} name */
export function iconSvg(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `icons/sprite.svg#${name}`);
  svg.append(use);
  return svg;
}

/**
 * Non-blocking toast. Text is always assigned with textContent.
 * @param {string} message
 * @param {'info' | 'success' | 'error'} [kind]
 */
export function toast(message, kind = 'info') {
  const stack = $('[data-toasts]') || document.body.appendChild(el('div', { class: 'toast-stack', 'data-toasts': '' }));
  const node = el('div', { class: `toast toast--${kind}`, role: kind === 'error' ? 'alert' : 'status' }, [
    el('span', { text: message }),
  ]);
  stack.append(node);
  window.setTimeout(() => {
    node.classList.add('is-leaving');
    window.setTimeout(() => node.remove(), 260);
  }, kind === 'error' ? 5200 : 3400);
}

/**
 * Copy text, preferring the async clipboard API and falling back to a hidden textarea.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyText(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }

  try {
    const area = el('textarea', {
      value: text,
      readonly: '',
      style: 'position:fixed;top:-1000px;opacity:0',
    });
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------------
   Tiny WebAudio cues. Created on first user gesture so autoplay policies are
   satisfied, and skipped entirely when the user turns sounds off.
   --------------------------------------------------------------------------- */

let audioContext = null;
let soundEnabled = true;

/** @param {boolean} enabled */
export function setSoundEnabled(enabled) {
  soundEnabled = Boolean(enabled);
}

function context() {
  if (!soundEnabled) return null;
  if (audioContext) return audioContext;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioContext = new Ctor();
    return audioContext;
  } catch {
    return null;
  }
}

/**
 * @param {Array<{freq: number, at: number, dur: number, gain?: number}>} notes
 */
function play(notes) {
  const ctx = context();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const now = ctx.currentTime;

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = note.freq;
    const start = now + note.at;
    const peak = note.gain ?? 0.045;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + note.dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + note.dur + 0.02);
  }
}

export const sounds = {
  join: () => play([{ freq: 523.25, at: 0, dur: 0.14 }, { freq: 783.99, at: 0.1, dur: 0.2 }]),
  leave: () => play([{ freq: 392, at: 0, dur: 0.16 }, { freq: 261.63, at: 0.1, dur: 0.24 }]),
  raise: () => play([{ freq: 659.25, at: 0, dur: 0.12 }, { freq: 880, at: 0.08, dur: 0.14 }]),
  message: () => play([{ freq: 880, at: 0, dur: 0.09, gain: 0.03 }, { freq: 1046.5, at: 0.07, dur: 0.12, gain: 0.03 }]),
  reaction: () => play([{ freq: 1046.5, at: 0, dur: 0.1, gain: 0.025 }]),
  error: () => play([{ freq: 220, at: 0, dur: 0.2, gain: 0.05 }]),
};

/** Format a timestamp for chat bubbles. @param {number} ms */
export function formatClock(ms) {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Trap Tab focus inside a container (used by the menu drawer). */
export function trapFocus(container) {
  const selector =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /** @param {KeyboardEvent} event */
  return function handle(event) {
    if (event.key !== 'Tab') return;
    const items = $$(selector, container).filter((node) => node.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
}
