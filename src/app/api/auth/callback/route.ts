import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { EmailOtpType } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/types';

export async function GET(request: Request) {
  const { searchParams, origin: reqOrigin } = new URL(request.url);
  const code = searchParams.get('code');
  let tokenHash = searchParams.get('token_hash') || searchParams.get('token');
  let otpType = searchParams.get('type') as EmailOtpType | null;
  const errDesc = searchParams.get('error_description') || searchParams.get('error');
  let nextRaw = searchParams.get('next');

  // Recover token_hash/type if an upstream template appended `?token_hash=...` after an existing `?next=...`
  if (!tokenHash && nextRaw && nextRaw.includes('?token_hash=')) {
    const [cleanNext, embeddedQuery] = nextRaw.split('?');
    nextRaw = cleanNext;
    const embedded = new URLSearchParams(embeddedQuery);
    tokenHash = embedded.get('token_hash') || embedded.get('token');
    if (!otpType) otpType = embedded.get('type') as EmailOtpType | null;
  }

  const safeNext = nextRaw && nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : null;

  // Accurately resolve public origin behind reverse proxies / Vercel
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const isLocalHost = Boolean(host && (host.includes('localhost') || host.startsWith('127.0.0.1')));
  const proto = request.headers.get('x-forwarded-proto') || (isLocalHost ? 'http' : 'https');
  const origin = host ? `${proto}://${host}` : reqOrigin;

  const errorPage = safeNext?.startsWith('/admin-login') ? '/admin-login' : '/login';

  if (errDesc && !code && !tokenHash) {
    const modeSuffix = otpType === 'recovery' ? '&mode=forgot' : '';
    return NextResponse.redirect(
      `${origin}${errorPage}?error=${encodeURIComponent(errDesc)}${modeSuffix}`,
    );
  }

  if (code || (tokenHash && otpType)) {
    const cookieStore = await cookies();
    const cookiesToSet: { name: string; value: string; options: any }[] = [];

    const supabase = createServerClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder-project.supabase.co',
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key-for-build-prerendering',
      {
        cookies: {
          getAll() {
            return cookieStore.getAll();
          },
          setAll(items) {
            items.forEach(({ name, value, options }) => {
              try {
                cookieStore.set(name, value, options);
              } catch {}
              cookiesToSet.push({ name, value, options });
            });
          },
        },
      },
    );

    let session = null;
    let authError: any = null;

    if (code) {
      const res = await supabase.auth.exchangeCodeForSession(code);
      session = res.data?.session ?? null;
      authError = res.error;
    } else if (tokenHash && otpType) {
      const res = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: otpType });
      session = res.data?.session ?? null;
      authError = res.error;
    }

    if (!authError && session?.user) {
      const { createAdminSupabase } = await import('@/lib/supabase/server');
      const admin = createAdminSupabase();

      // Check existing role or auto-link pre-registered instructor email
      const { data: userRow } = await (admin as any)
        .from('users')
        .select('role')
        .eq('id', session.user.id)
        .maybeSingle();

      let role = (userRow as any)?.role ?? null;
      if (!role && session.user.email) {
        const { data: inst } = await (admin as any)
          .from('instructors')
          .select('id, auth_id')
          .ilike('email', session.user.email)
          .maybeSingle();
        if (inst) {
          role = 'instructor';
          await (admin as any).from('users').upsert({ id: session.user.id, role: 'instructor' });
          if (!inst.auth_id) {
            await (admin as any).from('instructors').update({ auth_id: session.user.id }).eq('id', inst.id);
          }
        }
      }

      if (!role) {
        role = 'student';
        await (admin as any).from('users').upsert({ id: session.user.id, role: 'student' });
      }

      // Honor explicit next target (e.g. /login?mode=reset-password or /login?mode=complete-signup)
      let redirectTarget = safeNext ? `${origin}${safeNext}` : `${origin}/student`;

      if (otpType === 'recovery' && !safeNext) {
        redirectTarget = `${origin}/login?mode=reset-password`;
      } else if (!safeNext) {
        if (role === 'admin') {
          redirectTarget = `${origin}/admin`;
        } else if (role === 'instructor') {
          redirectTarget = `${origin}/instructor`;
        } else {
          // Check if student profile already has phone (match by auth_id OR email OR phone)
          const phoneDigits = (session.user.phone || session.user.user_metadata?.phone || '')
            .replace(/\D/g, '')
            .slice(-10);
          const stuOr = [
            `auth_id.eq.${session.user.id}`,
            session.user.email ? `email.ilike.${session.user.email}` : null,
            phoneDigits ? `phone.eq.${phoneDigits}` : null,
          ]
            .filter(Boolean)
            .join(',');

          const { data: matched } = await (admin as any)
            .from('students')
            .select('id, phone, auth_id')
            .or(stuOr)
            .order('created_at', { ascending: false })
            .limit(10);

          const withPhone = (matched || []).find((r: any) => r.phone);
          if (withPhone && withPhone.auth_id !== session.user.id) {
            await (admin as any)
              .from('students')
              .update({ auth_id: session.user.id })
              .eq('id', withPhone.id);
          }

          if (!withPhone) {
            redirectTarget = `${origin}/login?step=phone`;
          }
        }
      }

      const response = NextResponse.redirect(redirectTarget);
      cookiesToSet.forEach(({ name, value, options }) => {
        response.cookies.set(name, value, options);
      });
      return response;
    }

    if (authError?.message?.toLowerCase().includes('code verifier')) {
      return NextResponse.redirect(
        `${origin}${errorPage}?error=${encodeURIComponent(
          'This verification link was opened in a different browser or session. Please enter the email OTP code or request a fresh reset link here.',
        )}`,
      );
    }
  }

  return NextResponse.redirect(
    `${origin}${errorPage}?error=${encodeURIComponent(
      'Verification link expired or invalid. Please use a fresh email OTP code or request a new link.',
    )}`,
  );
}
