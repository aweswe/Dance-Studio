import { describe, it, expect } from 'vitest';
import { signPostPayToken, verifyPostPayToken } from './post-pay-token';

describe('post-pay-token HMAC signing', () => {
  it('signs and verifies valid payload cleanly', () => {
    const token = signPostPayToken({
      orderId: 'PP_12345_abcd',
      studentId: 'stu-1',
      paymentId: 'pay-1',
      kind: 'enrol',
    });

    const verified = verifyPostPayToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.orderId).toBe('PP_12345_abcd');
    expect(verified?.studentId).toBe('stu-1');
    expect(verified?.paymentId).toBe('pay-1');
  });

  it('rejects tampered, malformed, and expired tokens', () => {
    const token = signPostPayToken({ orderId: 'PP_123' }, 3600);
    const [body, sig] = token.split('.');
    const tamperedSig = sig.slice(0, -1) + (sig.endsWith('a') ? 'b' : 'a');

    expect(verifyPostPayToken(`${body}.${tamperedSig}`)).toBeNull();
    expect(verifyPostPayToken('invalid-no-dot')).toBeNull();
    expect(verifyPostPayToken(null)).toBeNull();

    const expired = signPostPayToken({ orderId: 'PP_OLD' }, -10);
    expect(verifyPostPayToken(expired)).toBeNull();
  });
});
