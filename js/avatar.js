import { fitDimensions, MAX_AVATAR_DATA_URL, validateAvatarFile } from './core.js';

/**
 * Read an image file and produce a square-ish, resized WebP data URL.
 * Never touches the network: the file is decoded locally in a canvas.
 *
 * @param {File | null | undefined} file
 * @param {number} [maxSize]
 * @returns {Promise<{ok: true, dataUrl: string} | {ok: false, error: string}>}
 */
export async function prepareAvatar(file, maxSize = 192) {
  const check = validateAvatarFile(file);
  if (!check.ok) return { ok: false, error: check.error };

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, error: 'That image could not be decoded. Try a different file.' };
  }

  const size = Math.min(maxSize, 256);
  const { width, height } = fitDimensions(bitmap.width, bitmap.height, size);
  if (!width || !height) {
    bitmap.close?.();
    return { ok: false, error: 'That image has no drawable pixels.' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close?.();
    return { ok: false, error: 'This browser cannot prepare the image.' };
  }

  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  let dataUrl = '';
  try {
    dataUrl = canvas.toDataURL('image/webp', 0.82);
  } catch {
    dataUrl = '';
  }
  if (!dataUrl.startsWith('data:image/webp')) {
    try {
      dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    } catch {
      dataUrl = '';
    }
  }
  if (!dataUrl || dataUrl.length > MAX_AVATAR_DATA_URL) {
    return { ok: false, error: 'That image is too detailed. Try a smaller or simpler photo.' };
  }

  return { ok: true, dataUrl };
}

/**
 * Paint an avatar node: photo when safe and present, initials otherwise.
 * Uses textContent and a plain <img>, so remote values cannot inject markup.
 *
 * @param {HTMLElement | null} node
 * @param {{name?: string, avatar?: string} | null} identity
 * @param {(name: unknown) => string} initialsFn
 */
export function paintAvatar(node, identity, initialsFn) {
  if (!node) return;
  const name = identity?.name || '';
  const avatar = identity?.avatar || '';
  node.replaceChildren();

  if (avatar) {
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.loading = 'lazy';
    img.src = avatar;
    img.addEventListener('error', () => {
      node.replaceChildren(document.createTextNode(initialsFn(name)));
    });
    node.append(img);
    return;
  }

  node.textContent = initialsFn(name);
}
