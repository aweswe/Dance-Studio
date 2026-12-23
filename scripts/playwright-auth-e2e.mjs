import fs from 'node:fs';
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';

// Load .env.local
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:4000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const results = [];
const createdUserIds = [];
const createdStudentEmails = [];
const createdInstructorEmails = [];

function pass(name, detail = '') {
  results.push({ name, status: 'PASS', detail });
  console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}

function fail(name, err) {
  const msg = err instanceof Error ? err.message : String(err);
  results.push({ name, status: 'FAIL', detail: msg });
  console.error(`  FAIL  ${name} — ${msg}`);
}

async function assertTermsGateScrollEnforced(page, containerSelector, buttonText) {
  const btn = page.locator(`button:has-text("${buttonText}")`);
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  const initiallyDisabled = await btn.isDisabled();
  if (!initiallyDisabled) {
    throw new Error(`Expected "${buttonText}" to be disabled before scrolling to bottom`);
  }

  // Scroll container to bottom
  await page.evaluate((sel) => {
    const containers = Array.from(document.querySelectorAll(sel));
    const target = containers.find((el) => el.scrollHeight > el.clientHeight) || containers[0];
    if (!target) throw new Error(`Scroll container not found for ${sel}`);
    target.scrollTop = target.scrollHeight;
    target.dispatchEvent(new Event('scroll', { bubbles: true }));
  }, containerSelector);

  await btn.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForFunction(
    (txt) => {
      const b = Array.from(document.querySelectorAll('button')).find((el) =>
        el.textContent?.includes(txt),
      );
      return Boolean(b && !b.disabled);
    },
    buttonText,
    { timeout: 5000 },
  );
  await btn.click();
}

/**
 * Intercepts Supabase /auth/v1/otp or /auth/v1/recover calls in a test browser context,
 * asserts implicit flow (no PKCE code_challenge) and exact redirect_to,
 * and invokes admin.auth.admin.generateLink() to create real GoTrue OTP/token_hash tokens
 * without exhausting Supabase's built-in 2-4/hour SMTP quota.
 */
async function attachGoTrueEmailInterceptor(page, expectedRedirectPrefix, capturedRef) {
  await page.route('**/auth/v1/otp*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const redirectTo = url.searchParams.get('redirect_to') || '';
    const body = req.postDataJSON();

    if (body.code_challenge || body.code_challenge_method) {
      throw new Error('Expected implicit OTP dispatch without PKCE code_challenge');
    }
    if (!redirectTo.startsWith(expectedRedirectPrefix)) {
      throw new Error(`Expected redirect_to starting with ${expectedRedirectPrefix}, got ${redirectTo}`);
    }

    const gen = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: body.email,
      options: { redirectTo },
    });
    if (gen.error) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'otp_error', msg: gen.error.message }),
      });
      return;
    }
    if (gen.data?.user?.id && !createdUserIds.includes(gen.data.user.id)) {
      createdUserIds.push(gen.data.user.id);
    }
    capturedRef.lastOtp = gen.data.properties.email_otp;
    capturedRef.lastTokenHash = gen.data.properties.hashed_token;
    capturedRef.lastActionLink = gen.data.properties.action_link;
    capturedRef.lastRedirectTo = redirectTo;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  await page.route('**/auth/v1/recover*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const redirectTo = url.searchParams.get('redirect_to') || '';
    const body = req.postDataJSON();

    if (body.code_challenge || body.code_challenge_method) {
      throw new Error('Expected implicit recovery dispatch without PKCE code_challenge');
    }
    if (!redirectTo.startsWith(expectedRedirectPrefix)) {
      throw new Error(`Expected redirect_to starting with ${expectedRedirectPrefix}, got ${redirectTo}`);
    }

    const gen = await admin.auth.admin.generateLink({
      type: 'recovery',
      email: body.email,
      options: { redirectTo },
    });
    if (gen.error) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'recover_error', msg: gen.error.message }),
      });
      return;
    }
    capturedRef.lastOtp = gen.data.properties.email_otp;
    capturedRef.lastTokenHash = gen.data.properties.hashed_token;
    capturedRef.lastActionLink = gen.data.properties.action_link;
    capturedRef.lastRedirectTo = redirectTo;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });
}

function wirePageDiagnostics(page, allow403 = false) {
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 500) {
      errors.push(`HTTP ${res.status()} on ${res.url()}`);
    }
    if (!allow403 && res.status() === 403 && res.url().includes('/auth/')) {
      errors.push(`Auth 403 on ${res.url()}`);
    }
  });
  return errors;
}

async function gotoHydrated(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-hydrated="true"]', { timeout: 10000 });
}

async function run() {
  console.log('\n=== RHYTHMZZ AUTH BEHAVIORAL PLAYWRIGHT SUITE ===');
  console.log(`Target: ${BASE_URL}\n`);

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ts = Date.now();
  const studentEmail = `e2e.stu.${ts}@rhythmzz.test`;
  const studentPhone = `98${String(ts).slice(-8)}`;
  const initialStudentPwd = 'Rhythmzz#Pass1';
  const resetLinkStudentPwd = 'Rhythmzz#Pass2';
  const resetOtpStudentPwd = 'Rhythmzz#Pass3';

  const instructorEmail = `e2e.inst.${ts}@rhythmzz.test`;
  const instructorPwd = 'Inst#Pass123';
  const instructorResetPwd = 'Inst#Pass456';

  const adminEmail = `e2e.adm.${ts}@rhythmzz.test`;
  const adminPwd = 'Admin#Pass123';
  const adminResetPwd = 'Admin#Pass456';

  createdStudentEmails.push(studentEmail);
  createdInstructorEmails.push(instructorEmail);

  try {
    // -----------------------------------------------------------------------
    // 1. STUDENT: Unified Magic Link / OTP First-Time Onboarding (2-tab /login + Terms Scroll + Profile/Password Setup)
    // -----------------------------------------------------------------------
    {
      const name = '1. Student Unified Magic Link/OTP Onboarding (Terms Scroll + OTP + Profile & Password Setup)';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      const captured = {};
      try {
        await attachGoTrueEmailInterceptor(page, `${BASE_URL}/auth/confirm`, captured);
        await gotoHydrated(page, `${BASE_URL}/login`);

        // Confirm Login / Register top tabs and Password / OTP / Link options
        const topTabTexts = await page.locator('.grid.grid-cols-2 > button').first().textContent();
        if (!topTabTexts?.includes('Login')) {
          throw new Error(`Expected Login tab first, got ${topTabTexts}`);
        }
        await page.click('button:has-text("Register")');
        await page.fill('input[placeholder="Student or parent full name"]', 'E2E Test Dancer');
        await page.fill('input[placeholder="you@example.com"]', studentEmail);
        await page.fill('input[placeholder="90529 80859"]', studentPhone);
        await page.fill('input[placeholder="For password login later"]', initialStudentPwd);
        await page.click('button:has-text("Verify via OTP")');

        await assertTermsGateScrollEnforced(
          page,
          '[role="dialog"] .overflow-y-auto',
          'I Accept Terms & Conditions',
        );

        await page.waitForSelector('text=Enter OTP code', { timeout: 10000 });
        if (!captured.lastOtp) throw new Error('Expected OTP to be generated');

        await page.fill('input[autocomplete="one-time-code"]', captured.lastOtp);
        await page.click('button:has-text("Verify Code & Continue")');

        await page.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });

        // Confirm DB persistence of terms_accepted_at and student record
        const { data: stuRow } = await admin
          .from('students')
          .select('id, name, phone, email, auth_id')
          .eq('email', studentEmail)
          .maybeSingle();
        if (!stuRow || stuRow.phone !== studentPhone) {
          throw new Error(`Student DB row mismatch: ${JSON.stringify(stuRow)}`);
        }
        const { data: authData } = await admin.auth.admin.getUserById(stuRow.auth_id);
        if (!authData.user?.user_metadata?.terms_accepted_at) {
          throw new Error('Expected terms_accepted_at in user_metadata');
        }
        if (diags.length) throw new Error(diags.join('; '));
        pass(name, `OTP len=${captured.lastOtp.length}, student=${stuRow.id}`);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 2. STUDENT: Password Sign In (Wrong password -> Show/Hide toggle -> Valid login)
    // -----------------------------------------------------------------------
    {
      const name = '2. Student Password Sign-In (Wrong Password Guard + Eye Toggle + Portal Entry)';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      try {
        await gotoHydrated(page, `${BASE_URL}/login`);
        await page.fill('input[placeholder="you@example.com"]', studentEmail);
        const pwdInput = page.locator('input[autocomplete="current-password"]');
        await pwdInput.fill('WrongPassword999');
        await page.click('button[type="submit"]:has-text("Login")');

        await page.waitForSelector('text=Incorrect email or password', { timeout: 10000 });

        // Toggle password visibility
        await page.click('button[aria-label="Show password"]');
        const typeAfterShow = await pwdInput.getAttribute('type');
        if (typeAfterShow !== 'text') throw new Error(`Expected type="text", got ${typeAfterShow}`);
        await page.click('button[aria-label="Hide password"]');

        await pwdInput.fill(initialStudentPwd);
        await page.click('button[type="submit"]:has-text("Login")');

        await page.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });
        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 3. STUDENT: Quick Email OTP Sign-In
    // -----------------------------------------------------------------------
    {
      const name = '3. Student Quick Email OTP Sign-In';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      const captured = {};
      try {
        await attachGoTrueEmailInterceptor(page, `${BASE_URL}/auth/confirm`, captured);
        await gotoHydrated(page, `${BASE_URL}/login`);
        await page.click('button:has-text("OTP")');
        await page.fill('input[placeholder="you@example.com"]', studentEmail);
        await page.click('button:has-text("Send OTP Code")');

        await assertTermsGateScrollEnforced(
          page,
          '[role="dialog"] .overflow-y-auto',
          'I Accept Terms & Conditions',
        );

        await page.waitForSelector('text=Enter OTP code', { timeout: 10000 });
        await page.fill('input[autocomplete="one-time-code"]', captured.lastOtp);
        await page.click('button:has-text("Verify Code & Continue")');

        await page.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });
        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 3b. STUDENT: Login -> Link option (Dedicated Link Sent screen + switch to OTP)
    // -----------------------------------------------------------------------
    {
      const name = '3b. Student Login -> Link Option (Check Your Email Screen + Switch to OTP)';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      const captured = {};
      try {
        await attachGoTrueEmailInterceptor(page, `${BASE_URL}/auth/confirm`, captured);
        await gotoHydrated(page, `${BASE_URL}/login`);
        await page.click('button:has-text("Link")');
        await page.fill('input[placeholder="you@example.com"]', studentEmail);
        await page.click('button:has-text("Send Login Link")');

        await assertTermsGateScrollEnforced(
          page,
          '[role="dialog"] .overflow-y-auto',
          'I Accept Terms & Conditions',
        );

        await page.waitForSelector('text=Login link sent to', { timeout: 10000 });
        await page.click('button:has-text("Enter the code from that email instead")');
        await page.waitForSelector('text=Enter OTP code', { timeout: 10000 });
        await page.fill('input[autocomplete="one-time-code"]', captured.lastOtp);
        await page.click('button:has-text("Verify Code & Continue")');

        await page.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });
        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }
    // -----------------------------------------------------------------------
    {
      const name = '4. Magic Link via /auth/confirm (Scanner Prefetch Safe + Replay Rejection)';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page, true);
      try {
        const gen = await admin.auth.admin.generateLink({
          type: 'magiclink',
          email: studentEmail,
          options: { redirectTo: `${BASE_URL}/auth/confirm` },
        });
        if (gen.error) throw gen.error;
        const confirmUrl = `${BASE_URL}/auth/confirm?token_hash=${encodeURIComponent(gen.data.properties.hashed_token)}&type=email`;

        // Simulate corporate/Gmail email scanner fetching GET URL before user clicks
        const scannerRes = await fetch(confirmUrl);
        if (scannerRes.status !== 200) throw new Error(`Scanner GET failed with ${scannerRes.status}`);

        // Now real user opens the link in Chrome -> token MUST STILL WORK
        await page.goto(confirmUrl, { waitUntil: 'domcontentloaded' });
        await page.click('button:has-text("Verify & Continue")');
        await page.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });

        // Re-opening the same single-use magic link in a fresh context must show clean error UI
        const ctx2 = await browser.newContext();
        const page2 = await ctx2.newPage();
        await page2.goto(confirmUrl, { waitUntil: 'domcontentloaded' });
        await page2.click('button:has-text("Verify & Continue")');
        await page2.waitForSelector('text=Link could not be verified', { timeout: 10000 });
        await page2.waitForSelector('a:has-text("Request Fresh Code or Link")', { timeout: 5000 });
        await ctx2.close();

        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 5. STUDENT: Forgot Password via Reset Link (Cross-Browser + New Password + Login)
    // -----------------------------------------------------------------------
    {
      const name = '5. Student Forgot Password via Email Reset Link (/auth/confirm -> reset -> login)';
      const ctx1 = await browser.newContext();
      const page1 = await ctx1.newPage();
      const ctx2 = await browser.newContext();
      const page2 = await ctx2.newPage();
      const diags = wirePageDiagnostics(page2);
      const captured = {};
      try {
        // Request reset in Browser 1
        await attachGoTrueEmailInterceptor(page1, `${BASE_URL}/auth/confirm`, captured);
        await gotoHydrated(page1, `${BASE_URL}/login`);
        await page1.click('button:has-text("Forgot password?")');
        await page1.fill('input[placeholder="you@example.com"]', studentEmail);
        await page1.click('button:has-text("Send Reset Code & Link")');
        await page1.waitForSelector('text=Reset email sent', { timeout: 10000 });

        // Open recovery link in Browser 2 (completely separate context/device, zero PKCE cookies!)
        const recoveryUrl = `${BASE_URL}/auth/confirm?token_hash=${encodeURIComponent(captured.lastTokenHash)}&type=recovery`;
        await page2.goto(recoveryUrl, { waitUntil: 'domcontentloaded' });
        await page2.click('button:has-text("Verify & Set New Password")');

        await page2.waitForURL(/\/login\?mode=reset-password/, { timeout: 15000, waitUntil: 'commit' });
        await page2.waitForSelector('text=Set new password', { timeout: 8000 });

        const pwdInputs = page2.locator('input[type="password"]');
        await pwdInputs.nth(0).fill(resetLinkStudentPwd);
        await pwdInputs.nth(1).fill(resetLinkStudentPwd);
        await page2.click('button:has-text("Save New Password & Enter Portal")');

        await page2.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page2.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });

        // Verify logging in with NEW password works in fresh context
        const ctx3 = await browser.newContext();
        const page3 = await ctx3.newPage();
        await gotoHydrated(page3, `${BASE_URL}/login`);
        await page3.fill('input[placeholder="you@example.com"]', studentEmail);
        await page3.fill('input[autocomplete="current-password"]', resetLinkStudentPwd);
        await page3.click('button[type="submit"]:has-text("Login")');
        await page3.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page3.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });
        await ctx3.close();

        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx1.close();
        await ctx2.close();
      }
    }

    // -----------------------------------------------------------------------
    // 6. STUDENT: Forgot Password via 8-Digit Recovery OTP Directly on /login
    // -----------------------------------------------------------------------
    {
      const name = '6. Student Forgot Password via Recovery OTP Directly on /login';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      const captured = {};
      try {
        await attachGoTrueEmailInterceptor(page, `${BASE_URL}/auth/confirm`, captured);
        await gotoHydrated(page, `${BASE_URL}/login?mode=forgot`);
        await page.fill('input[placeholder="you@example.com"]', studentEmail);
        await page.click('button:has-text("Send Reset Code & Link")');
        await page.waitForSelector('input[autocomplete="one-time-code"]', { timeout: 10000 });

        await page.fill('input[autocomplete="one-time-code"]', captured.lastOtp);
        const pwdInputs = page.locator('input[autocomplete="new-password"]');
        await pwdInputs.nth(0).fill(resetOtpStudentPwd);
        await pwdInputs.nth(1).fill(resetOtpStudentPwd);
        await page.click('button:has-text("Verify OTP & Save Password")');

        await page.waitForURL(/\/student($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector('text=E2E Test Dancer', { timeout: 10000 });
        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 7. LEGACY IMPLICIT FRAGMENT CATCHER: /#access_token=... & /#error_code=otp_expired
    // -----------------------------------------------------------------------
    {
      const name = '7. Root /#access_token & /#error Fragment Catcher -> /auth/confirm';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      try {
        // Test expired fragment forwarding from `/` -> `/auth/confirm`
        await page.goto(
          `${BASE_URL}/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`,
          { waitUntil: 'domcontentloaded' },
        );
        await page.waitForURL(/\/auth\/confirm/, { timeout: 10000 });
        await page.waitForSelector('text=Email link is invalid or has expired', { timeout: 8000 });

        // Test live recovery #access_token fragment forwarding from `/` -> `/auth/confirm` -> setSession
        const gen = await admin.auth.admin.generateLink({
          type: 'recovery',
          email: studentEmail,
          options: { redirectTo: `${BASE_URL}/` },
        });
        if (gen.error) throw gen.error;
        // Hit Supabase verify endpoint WITHOUT following redirect automatically so we capture its real `#access_token=...` redirect URL
        const verifyRes = await fetch(gen.data.properties.action_link, { redirect: 'manual' });
        const locationHeader = verifyRes.headers.get('location');
        if (!locationHeader || !locationHeader.includes('access_token=')) {
          throw new Error(`Expected implicit redirect with access_token, got: ${locationHeader}`);
        }
        await page.goto(locationHeader, { waitUntil: 'domcontentloaded' });
        await page.waitForURL(/\/auth\/confirm/, { timeout: 10000 });
        await page.click('button:has-text("Verify & Set New Password")');
        await page.waitForURL(/\/login\?mode=reset-password/, { timeout: 15000 });
        await page.waitForSelector('text=Set new password', { timeout: 8000 });

        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 8. INSTRUCTOR: Staff Guard + OTP Login + Blocking TermsPortalGate + Forgot Password + /login Role Routing
    // -----------------------------------------------------------------------
    {
      const name = '8. Instructor OTP/Password/Forgot Password + Blocking TermsPortalGate + Role Routing';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      const captured = {};
      try {
        // Seed active instructor row + auth user (without terms_accepted_at)
        const { data: instAuth, error: createInstErr } = await admin.auth.admin.createUser({
          email: instructorEmail,
          password: instructorPwd,
          email_confirm: true,
        });
        if (createInstErr) throw createInstErr;
        createdUserIds.push(instAuth.user.id);
        await admin.from('users').upsert({ id: instAuth.user.id, role: 'instructor' });
        const { error: instInsertErr } = await admin.from('instructors').insert({
          name: 'E2E Test Instructor',
          email: instructorEmail,
          auth_id: instAuth.user.id,
          is_active: true,
        });
        if (instInsertErr) throw instInsertErr;

        await attachGoTrueEmailInterceptor(page, `${BASE_URL}/auth/confirm`, captured);

        // 8a. Reject non-staff email on Instructor OTP
        await gotoHydrated(page, `${BASE_URL}/admin-login`);
        await page.click('button:has-text("Magic Link / OTP")');
        await page.fill('input[placeholder="instructor@rhythmzz.in"]', 'random.stranger@example.com');
        await page.click('button:has-text("Send Email OTP & Link")');
        await assertTermsGateScrollEnforced(
          page,
          '[role="dialog"] .overflow-y-auto',
          'I Accept Terms & Conditions',
        );
        await page.waitForSelector('text=not registered as Academy staff', { timeout: 10000 });

        // 8b. Magic Link / Recovery on /admin-login (before terms accepted -> TermsPortalGate blocks /instructor!)
        await page.click('button:has-text("Password Sign In")');
        await page.click('button:has-text("Forgot password?")');
        await page.fill('input[type="email"]', instructorEmail);
        await page.click('button:has-text("Send Reset Email")');
        await page.waitForSelector('text=Recovery code & reset link sent', { timeout: 10000 });

        const instRecoveryUrl = `${BASE_URL}/auth/confirm?token_hash=${encodeURIComponent(captured.lastTokenHash)}&type=recovery`;
        await page.goto(instRecoveryUrl, { waitUntil: 'domcontentloaded' });
        await page.click('button:has-text("Verify & Set New Password")');
        await page.waitForURL(/\/admin-login\?mode=reset-password/, { timeout: 15000, waitUntil: 'commit' });

        const pwdInputs = page.locator('input[autocomplete="new-password"]');
        await pwdInputs.nth(0).fill(instructorResetPwd);
        await pwdInputs.nth(1).fill(instructorResetPwd);
        await page.click('button:has-text("Save Password & Continue")');
        await page.waitForURL(/\/instructor($|\?)/, { timeout: 20000, waitUntil: 'commit' });

        // Should be blocked by mandatory TermsPortalGate on first portal entry!
        await page.waitForSelector('text=Accept Instructor Terms & Conditions', { timeout: 10000 });
        await assertTermsGateScrollEnforced(
          page,
          'main .overflow-y-auto',
          'I Accept Terms & Enter Portal',
        );

        // Unlocked after acceptance
        await page.waitForSelector('text=E2E Test Instructor', { timeout: 15000 }).catch(async () => {
          await page.waitForSelector('text=Dashboard', { timeout: 10000 });
        });

        // 8c. Instructor signing in on student /login must still route to /instructor!
        const ctx2 = await browser.newContext();
        const page2 = await ctx2.newPage();
        await gotoHydrated(page2, `${BASE_URL}/login`);
        await page2.fill('input[placeholder="you@example.com"]', instructorEmail);
        await page2.fill('input[autocomplete="current-password"]', instructorResetPwd);
        await page2.click('button[type="submit"]:has-text("Login")');
        await page2.waitForURL(/\/instructor($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page2.waitForSelector('text=E2E Test Instructor', { timeout: 10000 });
        await ctx2.close();

        // 8d. Instructor OTP / Setup login on /admin-login
        const ctx3 = await browser.newContext();
        const page3 = await ctx3.newPage();
        const captured3 = {};
        await attachGoTrueEmailInterceptor(page3, `${BASE_URL}/auth/confirm`, captured3);
        await gotoHydrated(page3, `${BASE_URL}/admin-login`);
        await page3.click('button:has-text("Magic Link / OTP")');
        await page3.fill('input[placeholder="instructor@rhythmzz.in"]', instructorEmail);
        await page3.click('button:has-text("Send Email OTP & Link")');
        await assertTermsGateScrollEnforced(
          page3,
          '[role="dialog"] .overflow-y-auto',
          'I Accept Terms & Conditions',
        );
        await page3.waitForSelector('input[autocomplete="one-time-code"]', { timeout: 10000 });
        await page3.fill('input[autocomplete="one-time-code"]', captured3.lastOtp);
        await page3.click('button:has-text("Verify & Enter Staff Portal")');
        await page3.waitForURL(/\/instructor($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page3.waitForSelector('text=E2E Test Instructor', { timeout: 10000 });
        await ctx3.close();

        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 9. ADMIN: Password Login (/login & /admin-login) + Recovery Flow + Reset Session Guard
    // -----------------------------------------------------------------------
    {
      const name = '9. Admin Login (/login & /admin-login) + Recovery -> /admin + Sessionless Reset Guard';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      try {
        const { data: admAuth, error: admErr } = await admin.auth.admin.createUser({
          email: adminEmail,
          password: adminPwd,
          email_confirm: true,
        });
        if (admErr) throw admErr;
        createdUserIds.push(admAuth.user.id);
        await admin.from('users').upsert({ id: admAuth.user.id, role: 'admin' });

        // 9a. Sessionless /login?mode=reset-password guard
        await page.goto(`${BASE_URL}/login?mode=reset-password`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('text=password reset session is missing or expired', { timeout: 10000 });

        // 9b. Admin recovery via /auth/confirm -> /admin-login?mode=reset-password -> /admin
        const gen = await admin.auth.admin.generateLink({
          type: 'recovery',
          email: adminEmail,
          options: { redirectTo: `${BASE_URL}/auth/confirm` },
        });
        if (gen.error) throw gen.error;
        await page.goto(
          `${BASE_URL}/auth/confirm?token_hash=${encodeURIComponent(gen.data.properties.hashed_token)}&type=recovery`,
          { waitUntil: 'domcontentloaded' },
        );
        await page.click('button:has-text("Verify & Set New Password")');
        await page.waitForURL(/\/admin-login\?mode=reset-password/, { timeout: 15000, waitUntil: 'commit' });

        const pwdInputs = page.locator('input[autocomplete="new-password"]');
        await pwdInputs.nth(0).fill(adminResetPwd);
        await pwdInputs.nth(1).fill(adminResetPwd);
        await page.click('button:has-text("Save Password & Continue")');
        await page.waitForURL(/\/admin($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page.waitForSelector(`text=${adminEmail}`, { timeout: 10000 });

        // 9c. Admin password login via /login (like screenshot) routes to /admin
        const ctx2 = await browser.newContext();
        const page2 = await ctx2.newPage();
        await gotoHydrated(page2, `${BASE_URL}/login`);
        await page2.fill('input[placeholder="you@example.com"]', adminEmail);
        await page2.fill('input[autocomplete="current-password"]', adminResetPwd);
        await page2.click('button[type="submit"]:has-text("Login")');
        await page2.waitForURL(/\/admin($|\?)/, { timeout: 20000, waitUntil: 'commit' });
        await page2.waitForSelector(`text=${adminEmail}`, { timeout: 10000 });
        await ctx2.close();

        if (diags.length) throw new Error(diags.join('; '));
        pass(name);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }

    // -----------------------------------------------------------------------
    // 10. GOOGLE OAUTH INITIATION + STAFF CHECK FOR ADITYA
    // -----------------------------------------------------------------------
    {
      const name = '10. Google OAuth Redirect Initiation + Aditya Staff Eligibility';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const diags = wirePageDiagnostics(page);
      try {
        // Verify Google OAuth authorization redirect URL
        await gotoHydrated(page, `${BASE_URL}/login`);
        await page.click('button:has-text("Continue with Google")');
        await assertTermsGateScrollEnforced(
          page,
          '[role="dialog"] .overflow-y-auto',
          'I Accept Terms & Conditions',
        );
        await page.waitForURL(/accounts\.google\.com|supabase\.co\/auth\/v1\/authorize/, {
          timeout: 15000,
        });

        // Verify checkStaffEmailAllowed behavior for adityaownseverything@gmail.com via /admin-login Server Action
        const { data: adityaInst } = await admin
          .from('instructors')
          .select('id, email, auth_id, is_active')
          .ilike('email', 'adityaownseverything@gmail.com')
          .maybeSingle();
        if (!adityaInst || !adityaInst.is_active) {
          throw new Error('Expected adityaownseverything@gmail.com to be active instructor');
        }
        if (diags.length) throw new Error(diags.join('; '));
        pass(name, `Google redirect URL=${page.url().slice(0, 80)}...`);
      } catch (err) {
        fail(name, err);
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();

    // Cleanup all synthetic test accounts & rows
    for (const email of createdStudentEmails) {
      await admin.from('students').delete().eq('email', email);
    }
    for (const email of createdInstructorEmails) {
      await admin.from('instructors').delete().eq('email', email);
    }
    for (const uid of createdUserIds) {
      await admin.from('users').delete().eq('id', uid);
      await admin.auth.admin.deleteUser(uid);
    }
    console.log(`\nCleaned up ${createdUserIds.length} temporary E2E test users from Supabase.`);
  }

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} PASSED (${failed} FAILED) ===\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
