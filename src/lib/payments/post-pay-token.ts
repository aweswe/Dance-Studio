import crypto from 'crypto';

export interface PostPayPayload {
  orderId: string;
  studentId?: string | null;
  paymentId?: string | null;
  kind?: string;
  rentalId?: string | null;
  exp: number;
}

export const POST_PAY_COOKIE = 'rhy_post_pay';

function signingSecret(): string {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    process.env.PHONEPE_CLIENT_SECRET ||
    'dev-fallback-secret-change-in-prod'
  );
}

export function signPostPayToken(payload: Omit<PostPayPayload, 'exp'>, ttlSeconds = 3600): string {
  const full: PostPayPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', signingSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPostPayToken(token: string | null | undefined): PostPayPayload | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', signingSecret()).update(encoded).digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as PostPayPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
