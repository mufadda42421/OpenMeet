import test from 'node:test';
import assert from 'node:assert/strict';

import {
  APP_NAME,
  APP_VERSION,
  AVATAR_TYPES,
  FILTERS,
  MAX_AVATAR_FILE_BYTES,
  MAX_AVATAR_DATA_URL,
  MAX_CHAT_LENGTH,
  MAX_NAME_LENGTH,
  MAX_SIGNAL_BYTES,
  REACTIONS,
  extractMeetingCode,
  filterCss,
  fitDimensions,
  formatDuration,
  generateMeetingCode,
  hostPeerId,
  initialsFor,
  isAllowedReaction,
  isSafeAvatarDataUrl,
  isValidMeetingCode,
  meetingLink,
  parseSignal,
  sanitizeChatText,
  sanitizeName,
  validateAvatarFile,
} from '../js/core.js';

test('app metadata is present', () => {
  assert.equal(APP_NAME, 'OpenMeet');
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
});

test('generateMeetingCode produces the 3-4-3 shape from an injected RNG', () => {
  assert.equal(generateMeetingCode(() => 0), 'aaa-aaaa-aaa');
  assert.equal(generateMeetingCode(() => 0.999999), 'zzz-zzzz-zzz');
  assert.match(generateMeetingCode(() => 0.5), /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
});

test('generateMeetingCode draws exactly ten letters and clamps bad RNG values', () => {
  let calls = 0;
  generateMeetingCode(() => {
    calls += 1;
    return 0.42;
  });
  assert.equal(calls, 10);
  assert.equal(generateMeetingCode(() => 1), 'zzz-zzzz-zzz');
  assert.equal(generateMeetingCode(() => Number.NaN), 'aaa-aaaa-aaa');
});

test('generateMeetingCode output is always a valid code', () => {
  for (let i = 0; i < 50; i += 1) {
    assert.equal(isValidMeetingCode(generateMeetingCode()), true);
  }
});

test('extractMeetingCode normalizes human input', () => {
  assert.equal(extractMeetingCode('abc-defg-hij'), 'abc-defg-hij');
  assert.equal(extractMeetingCode('  ABC DEFG HIJ '), 'abc-defg-hij');
  assert.equal(extractMeetingCode('ABC-DEFG-HIJ'), 'abc-defg-hij');
  assert.equal(extractMeetingCode('ABCDEFGHIJ'), 'abc-defg-hij');
  assert.equal(extractMeetingCode('?code=abc-defg-hij'), 'abc-defg-hij');
});

test('extractMeetingCode reads invite links and ignores unrelated letters', () => {
  assert.equal(
    extractMeetingCode('https://openmeet.example/meeting.html?code=abc-defg-hij'),
    'abc-defg-hij',
  );
  assert.equal(
    extractMeetingCode('https://openmeet.example/meeting.html?code=ABCDEFGHIJ&x=1#top'),
    'abc-defg-hij',
  );
  assert.equal(extractMeetingCode('https://openmeet.example/meeting.html'), '');
  assert.equal(extractMeetingCode('https://openmeet.example/abcdefghij'), '');
});

test('extractMeetingCode rejects malformed and unsafe input', () => {
  assert.equal(extractMeetingCode('ab-cdef-ghi'), '');
  assert.equal(extractMeetingCode('abc-defg-h1j'), '');
  assert.equal(extractMeetingCode('javascript:alert(1)'), '');
  assert.equal(extractMeetingCode(''), '');
  assert.equal(extractMeetingCode(null), '');
  assert.equal(extractMeetingCode(42), '');
});

test('isValidMeetingCode is strict', () => {
  assert.equal(isValidMeetingCode('abc-defg-hij'), true);
  assert.equal(isValidMeetingCode('ABC-defg-hij'), false);
  assert.equal(isValidMeetingCode('abc-defg-hi'), false);
  assert.equal(isValidMeetingCode('abc-defg-hijk'), false);
  assert.equal(isValidMeetingCode(null), false);
  assert.equal(isValidMeetingCode(''), false);
});

test('hostPeerId derives a safe PeerJS identifier', () => {
  assert.equal(hostPeerId('abc-defg-hij'), 'openmeet-abc-defg-hij');
  assert.equal(hostPeerId('ABC DEFG HIJ'), 'openmeet-abc-defg-hij');
  assert.equal(hostPeerId('nope'), '');
  assert.match(hostPeerId('abc-defg-hij'), /^[A-Za-z0-9](?:[A-Za-z0-9_-]*[A-Za-z0-9])$/);
});

test('sanitizeName trims, collapses, strips control characters, and caps length', () => {
  assert.equal(sanitizeName('  Ada   Lovelace  '), 'Ada Lovelace');
  assert.equal(sanitizeName('\u0000Ada\nLovelace'), 'Ada Lovelace');
  assert.equal(sanitizeName('   '), '');
  assert.equal(sanitizeName(null), '');
  const long = `${'a'.repeat(MAX_NAME_LENGTH)} extra`;
  assert.ok(sanitizeName(long).length <= MAX_NAME_LENGTH);
  assert.equal(sanitizeName(long).endsWith(' '), false);
});

test('initialsFor builds a compact avatar fallback', () => {
  assert.equal(initialsFor('Ada Lovelace'), 'AL');
  assert.equal(initialsFor('ada'), 'AD');
  assert.equal(initialsFor('Jean-Luc Picard'), 'JP');
  assert.equal(initialsFor('  '), '?');
  assert.equal(initialsFor(undefined), '?');
});

test('formatDuration produces call-timer strings', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(9_500), '0:09');
  assert.equal(formatDuration(59_999), '0:59');
  assert.equal(formatDuration(65_000), '1:05');
  assert.equal(formatDuration(3_661_000), '1:01:01');
  assert.equal(formatDuration(-500), '0:00');
  assert.equal(formatDuration(Number.NaN), '0:00');
  assert.equal(formatDuration(Infinity), '0:00');
});

test('filter catalog is complete and lookup falls back safely', () => {
  assert.ok(FILTERS.length >= 6);
  assert.equal(new Set(FILTERS.map((f) => f.id)).size, FILTERS.length);
  for (const filter of FILTERS) {
    assert.equal(typeof filter.label, 'string');
    assert.equal(typeof filter.css, 'string');
  }
  assert.match(filterCss('noir'), /grayscale/);
  assert.equal(filterCss('does-not-exist'), 'none');
  assert.equal(filterCss(undefined), 'none');
});

test('reaction whitelist only accepts known emojis', () => {
  assert.ok(REACTIONS.some((r) => r.emoji === '❤️'));
  assert.ok(REACTIONS.some((r) => r.emoji === '👍'));
  assert.equal(isAllowedReaction('❤️'), true);
  assert.equal(isAllowedReaction('💣'), false);
  assert.equal(isAllowedReaction(null), false);
});

test('validateAvatarFile enforces type and size', () => {
  assert.deepEqual(validateAvatarFile({ type: 'image/png', size: 2048 }), { ok: true, error: '' });
  assert.equal(validateAvatarFile({ type: 'image/jpeg', size: 2048 }).ok, true);
  assert.equal(validateAvatarFile({ type: 'image/webp', size: 2048 }).ok, true);
  assert.equal(validateAvatarFile({ type: 'text/plain', size: 10 }).ok, false);
  assert.equal(validateAvatarFile({ type: 'image/png', size: 0 }).ok, false);
  assert.equal(validateAvatarFile({ type: 'image/png', size: MAX_AVATAR_FILE_BYTES + 1 }).ok, false);
  assert.equal(validateAvatarFile(null).ok, false);
  assert.ok(AVATAR_TYPES.includes('image/png'));
});

test('fitDimensions preserves aspect ratio and never upscales', () => {
  assert.deepEqual(fitDimensions(512, 256, 256), { width: 256, height: 128 });
  assert.deepEqual(fitDimensions(100, 50, 256), { width: 100, height: 50 });
  assert.deepEqual(fitDimensions(300, 600, 256), { width: 128, height: 256 });
  assert.deepEqual(fitDimensions(500, 500, 192), { width: 192, height: 192 });
  assert.deepEqual(fitDimensions(0, 100), { width: 0, height: 0 });
  assert.deepEqual(fitDimensions(Number.NaN, 100), { width: 0, height: 0 });
});

test('sanitizeChatText keeps line breaks, strips control input, and caps size', () => {
  assert.equal(sanitizeChatText('  hi\nthere  '), 'hi\nthere');
  assert.equal(sanitizeChatText('a\u0000b\u0007c'), 'abc');
  assert.equal(sanitizeChatText('a\n\n\n\nb'), 'a\n\nb');
  assert.equal(sanitizeChatText(null), '');
  assert.ok(sanitizeChatText('x'.repeat(MAX_CHAT_LENGTH + 500)).length <= MAX_CHAT_LENGTH);
});

test('meetingLink builds a clean invite URL and never leaks host mode', () => {
  const link = meetingLink('https://openmeet.example/meeting.html?host=1#top', 'abc-defg-hij');
  const url = new URL(link);
  assert.equal(url.searchParams.get('code'), 'abc-defg-hij');
  assert.equal(url.searchParams.get('host'), null);
  assert.equal(url.hash, '');
  assert.equal(meetingLink('https://openmeet.example/meeting.html', 'bad'), '');
});

test('isSafeAvatarDataUrl only accepts base64 raster images within budget', () => {
  const png = `data:image/png;base64,${'A'.repeat(100)}`;
  assert.equal(isSafeAvatarDataUrl(png), true);
  assert.equal(isSafeAvatarDataUrl(`data:image/jpeg;base64,${'A'.repeat(100)}`), true);
  assert.equal(isSafeAvatarDataUrl(`data:image/webp;base64,${'A'.repeat(100)}`), true);
  assert.equal(isSafeAvatarDataUrl('data:image/svg+xml;base64,AAAA'), false);
  assert.equal(isSafeAvatarDataUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAvatarDataUrl(`data:image/png;base64,${'A'.repeat(MAX_AVATAR_DATA_URL)}`), false);
  assert.equal(isSafeAvatarDataUrl(null), false);
});

test('parseSignal accepts bounded JSON objects only', () => {
  assert.deepEqual(parseSignal('{"t":"chat","text":"hi"}'), { t: 'chat', text: 'hi' });
  assert.equal(parseSignal('not json'), null);
  assert.equal(parseSignal('[]'), null);
  assert.equal(parseSignal('null'), null);
  assert.equal(parseSignal('12'), null);
  assert.equal(parseSignal(null), null);
  assert.equal(parseSignal('x'.repeat(MAX_SIGNAL_BYTES + 1)), null);
});
