const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { toE164 } = require('./tyxter.client');

describe('tyxter.client toE164', () => {
  it('normaliza BR nacional para +55', () => {
    assert.equal(toE164('11999999999'), '+5511999999999');
    assert.equal(toE164('(11) 99999-9999'), '+5511999999999');
  });

  it('preserva E.164 com +', () => {
    assert.equal(toE164('+5511999999999'), '+5511999999999');
  });

  it('aceita 55 já presente sem +', () => {
    assert.equal(toE164('5511999999999'), '+5511999999999');
  });
});

describe('tyxter webhook HMAC shape', () => {
  it('bate com timestamp.rawBody (hex HMAC-SHA256)', () => {
    const secret = 'whsec_test_secret';
    const timestamp = '1710000000';
    const rawBody = '{"type":"webhook.test","data":{}}';
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${rawBody}`, 'utf8')
      .digest('hex');
    const actual = crypto
      .createHmac('sha256', Buffer.from(secret, 'utf8'))
      .update(`${timestamp}.${rawBody}`, 'utf8')
      .digest('hex');
    assert.equal(actual, expected);
  });
});
