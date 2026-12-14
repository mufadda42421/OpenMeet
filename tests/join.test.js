import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatCodeInput, resolveJoinMode } from '../js/core.js';

/**
 * "I typed the code and it opened a new room."
 *
 * The meeting page used to generate a fresh code whenever `host=1` was present
 * and the code from the URL did not parse. A link copied from the desktop's
 * address bar carries `host=1`, so a single garbled character turned a join into
 * a brand-new room that the desktop was never in — and the person was told
 * nothing. These cases pin the rule: a link either joins the room it names, or
 * it is rejected out loud. It never silently becomes a different room.
 */

describe('resolveJoinMode', () => {
  it('treats a bare host launch as a new meeting', () => {
    assert.deepEqual(resolveJoinMode({ code: '', host: true }), { mode: 'host', code: '' });
    assert.deepEqual(resolveJoinMode({ host: true }), { mode: 'host', code: '' });
  });

  it('hosts the code it was given', () => {
    assert.deepEqual(resolveJoinMode({ code: 'abc-defg-hij', host: true }), {
      mode: 'host',
      code: 'abc-defg-hij',
    });
  });

  it('joins as a guest when there is no host flag', () => {
    assert.deepEqual(resolveJoinMode({ code: 'abc-defg-hij' }), {
      mode: 'guest',
      code: 'abc-defg-hij',
    });
  });

  it('never turns a broken link into a different room', () => {
    for (const code of ['nonsense', 'abc-defg-hijx', 'abc', '123-456-789', 'abc-defg-hi']) {
      assert.deepEqual(
        resolveJoinMode({ code, host: true }),
        { mode: 'invalid', code: '' },
        `${code} must be rejected, not replaced with a new room`,
      );
      assert.deepEqual(resolveJoinMode({ code }), { mode: 'invalid', code: '' });
    }
  });

  it('rejects a guest launch with no code at all', () => {
    assert.deepEqual(resolveJoinMode({}), { mode: 'invalid', code: '' });
    assert.deepEqual(resolveJoinMode(), { mode: 'invalid', code: '' });
  });

  it('accepts the code however it was typed', () => {
    assert.deepEqual(resolveJoinMode({ code: 'ABC DEFG HIJ', host: false }), {
      mode: 'guest',
      code: 'abc-defg-hij',
    });
    assert.equal(
      resolveJoinMode({ code: 'https://example.com/meeting.html?code=abc-defg-hij' }).code,
      'abc-defg-hij',
    );
  });

  it('ignores anything but an explicit host flag', () => {
    assert.equal(resolveJoinMode({ code: 'abc-defg-hij', host: '0' }).mode, 'guest');
    assert.equal(resolveJoinMode({ code: 'abc-defg-hij', host: 'yes' }).mode, 'guest');
    assert.equal(resolveJoinMode({ code: 'abc-defg-hij', host: '1' }).mode, 'host');
  });
});

describe('formatCodeInput', () => {
  it('groups what is being typed', () => {
    assert.equal(formatCodeInput('abc').value, 'abc');
    assert.equal(formatCodeInput('abcdefg').value, 'abc-defg');
    assert.equal(formatCodeInput('ABCDEFGHIJ').value, 'abc-defg-hij');
    assert.equal(formatCodeInput('abc defg hij').value, 'abc-defg-hij');
  });

  it('marks a finished code as valid', () => {
    assert.deepEqual(formatCodeInput('abc-defg-hij'), { value: 'abc-defg-hij', valid: true });
  });

  it('never truncates a too-long entry into a different valid code', () => {
    // 11 letters used to be cut to 10 and silently became a real, wrong room.
    const result = formatCodeInput('abc-defg-hijk');
    assert.equal(result.valid, false);
    assert.notEqual(result.value, 'abc-defg-hij');
    assert.match(result.value, /k$/);
  });

  it('drops punctuation that is not part of a code', () => {
    assert.equal(formatCodeInput('  abc—defg—hij  ').value, 'abc-defg-hij');
    assert.equal(formatCodeInput('!').value, '');
  });

  it('survives nothing at all', () => {
    assert.deepEqual(formatCodeInput(undefined), { value: '', valid: false });
    assert.deepEqual(formatCodeInput(null), { value: '', valid: false });
  });
});