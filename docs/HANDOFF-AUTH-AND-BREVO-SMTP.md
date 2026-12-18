# Rhythmzz Academy — Auth Overhaul, Branded Email Templates & Brevo SMTP Handoff

**Date:** 18 December 2026  
**Branch:** `feat/auth-simplification-and-brevo-smtp` (branched from `main` at `83960c2`)  
**Supabase Project:** `pndbazmwnbqzkwwmmgaf`  
**Local Dev Server Tested On:** `http://localhost:4000`

---

## 1. Problems Diagnosed & Root Causes

1. **Broken Password Reset / Magic Links (`Verification link expired or invalid`):**
   - Supabase's default `{{ .ConfirmationURL }}` hit `*.supabase.co/auth/v1/verify` directly on `GET`, letting email security scanners prefetch and consume single-use tokens before users clicked.
   - Browser clients (`createBrowserClient`) defaulted to PKCE, causing `code verifier missing` errors whenever a reset/magic link opened in another browser, device, or mail webview.
   - Live Supabase **URL Configuration** had `site_url = "https://rhythmzz-dance-academy.vercel.app"` and an empty `uri_allow_list = ""`, silently rewriting `localhost:4000` and `www.rhythmzzdance.com` redirects back to `vercel.app`.
   - Implicit hash-fragment callbacks (`/#access_token=...` or `/#error=...`) landing on `/` were unreadable by server route handlers.

2. **8-Digit OTP Rejection on Login Forms:**
   - Live Supabase project (`pndbazmwnbqzkwwmmgaf`) generates **8-digit** OTPs (`mailer_otp_length = 8`), while `/login` and `/admin-login` previously enforced `maxLength={6}` and `otp.length !== 6`, rejecting valid codes.

3. **Instructor OTP Blocked for Google-Only / Pre-Registered Faculty:**
   - `admin-login` used `shouldCreateUser: false` on `signInWithOtp`, blocking active pre-registered or Google-authenticated instructors (such as `adityaownseverything@gmail.com`) who didn't yet have an `email` identity attached.

4. **Overly Complex 3-Tab Student Login Panel:**
   - `/login` presented 3 separate modes (`Password`, `Email OTP`, `First-Time Setup`). Simplified to **2 clean tabs** (`Password` with `Forgot password?`, and `Magic Link / OTP`) while retaining the mandatory scrollable Terms & Conditions modal and portal gate.

5. **Supabase Free-Tier Mailer & Template Restrictions:**
   - Supabase's built-in mailer was capped at `2` emails/hour and blocked modifying any email templates (`entitlement_required: auth.email_templates`) until a Custom SMTP provider was configured.
   - Brevo's **Authorized IPs** security toggle initially blocked `smtp-relay.brevo.com:587` (`525 5.7.1 Unauthorized IP address`) until SMTP IP blocking was deactivated in Brevo.

---

## 2. Application Code Changes

### Authentication & Callback Hardening
- **`src/app/(auth)/auth/confirm/page.tsx` (New):** Scanner-safe verification interstitial that requires explicit button click before calling `verifyOtp({ token_hash, type })` (preventing email scanners from burning tokens), handles `#access_token=` fragments via `setSession`, safely handles PKCE `?code=` with single-flight guards, and routes recovery/invites by role (`/admin-login?mode=reset-password` or `/login?mode=reset-password`).
- **`src/components/shared/auth-fragment-catcher.tsx` & `src/app/layout.tsx` (New/Updated):** Global listener that forwards Supabase implicit `#access_token=` or `#error=` hash fragments arriving on `/` or `/login` directly to `/auth/confirm`.
- **`src/lib/supabase/client.ts` (Updated):** Added `createImplicitAuthClient()` (`flowType: "implicit"`, isolated `storageKey: "rhythmzz-implicit-dispatch"`, `persistSession: false`) for cross-browser `signInWithOtp` and `resetPasswordForEmail` dispatches targeting `${origin}/auth/confirm`.
- **`src/app/api/auth/callback/route.ts` (Updated):** Fixed `127.0.0.1` `http` protocol detection, preserved Supabase `error_description`, added explicit cross-browser PKCE error guidance, and added defensive parsing if an older caller's `?next=...` query parameter has `?token_hash=...` appended to it.
- **`src/app/(public)/page.tsx` & `src/proxy.ts` (Updated):** Routed `/?token_hash=...` and `/login?token_hash=...` or `?code=...` callbacks directly to `/auth/confirm` or `/api/auth/callback` before client-side hydration races.
- **`src/actions/instructor-profile.ts` (Updated):** Switched `sendInstructorPasswordReset()` to use an implicit-flow Supabase client targeting `${siteUrl}/auth/confirm`, with fallback recovery URL generation on Rhythmzz's own `/auth/confirm` path.
- **`next.config.ts` (Updated):** Added `127.0.0.1:4000` and `localhost:4000` to `allowedDevOrigins`.

### Simplified 2-Tab Login & Staff OTP Eligibility
- **`src/app/(auth)/login/page.tsx` (Updated):**
  - Consolidated to **2 top tabs**: **`Password`** (with `Forgot password?` link) and **`Magic Link / OTP`** (unified for both new and returning users), plus `Continue with Google`.
  - Kept the mandatory scrollable **Terms & Conditions** modal (`TermsAcceptanceModal`) and blocking `TermsPortalGate` unchanged.
  - Added optional **Create Password** field on the post-OTP profile onboarding screen (`phone_prompt`) so new users can set a password right away for future password logins.
  - Updated OTP inputs to accept **6–8 digit** verification codes, added `useSyncExternalStore` hydration gating (`data-hydrated="true"`), checked active sessions on `?mode=reset-password`, and propagated `updateUser` errors cleanly.
- **`src/actions/profile.ts` & `src/app/(auth)/admin-login/page.tsx` (Updated):**
  - Added rate-limited `checkStaffEmailAllowed(email)` server action verifying active `instructors` rows or `users` (`admin`/`instructor`) roles before allowing staff OTP/Magic Link dispatch (solving Google-only staff OTP logins while blocking non-staff visitors).
  - Updated staff tabs to **`Password Sign In`** (with `Forgot password?`) and **`Magic Link / OTP`**, added OTP resend cooldown, 6–8 digit OTP validation, hydration safety, and password visibility toggles.

### Rhythmzz-Branded HTML Email Templates (`supabase/email-templates/`)
- Updated and created **13 HTML email templates** with zero Supabase branding/links, displaying one-time OTP codes (`{{ .Token }}`) where applicable and linking buttons to `{{ if .RedirectTo }}{{ .RedirectTo }}{{ else }}{{ .SiteURL }}/auth/confirm{{ end }}?token_hash={{ .TokenHash }}&type=...`:
  - **Auth Templates (6):** `confirm-signup.html`, `invite-user.html`, `magic-link.html`, `change-email.html`, `reset-password.html`, `reauthentication.html`
  - **Security Notification Templates (7):** `security-notifications/password-changed.html`, `email-changed.html`, `phone-changed.html`, `identity-linked.html`, `identity-unlinked.html`, `mfa-enrolled.html`, `mfa-unenrolled.html`
  - Updated `supabase/email-templates/README.md` and `supabase/config.toml`.

### Playwright Auth Behavioral Suite (`scripts/playwright-auth-e2e.mjs`)
- Added a 10-scenario end-to-end Playwright suite covering:
  1. Student unified 2-tab Magic Link/OTP onboarding (Terms scroll gate -> 8-digit OTP -> profile + optional password setup -> `/student` + DB metadata check)
  2. Student Password sign-in (wrong password error -> show/hide password toggle -> portal login)
  3. Student quick Email OTP sign-in
  4. Magic Link via `/auth/confirm` (automated scanner `GET` prefetch safety + single-use replay rejection)
  5. Student Forgot Password via reset link (cross-browser context with zero PKCE cookies -> `/login?mode=reset-password` -> login with new password)
  6. Student Forgot Password via 8-digit recovery OTP directly on `/login`
  7. Legacy root `/#access_token=` & `/#error_code=otp_expired` fragment forwarding to `/auth/confirm`
  8. Instructor OTP/Password/Forgot Password, non-staff guard, blocking `TermsPortalGate` scroll enforcement, and `/login` -> `/instructor` routing
  9. Admin login (`/login` & `/admin-login`), recovery flow, and sessionless reset guard
  10. Google OAuth redirect initiation and active instructor record check (`adityaownseverything@gmail.com`)

---

## 3. Live Supabase & Brevo Configuration Applied (Outside Git)

Applied directly to Supabase project `pndbazmwnbqzkwwmmgaf` via the Management API (`PATCH /v1/projects/pndbazmwnbqzkwwmmgaf/config/auth`, `HTTP 200`):

- **Site URL:** `https://www.rhythmzzdance.com`
- **Redirect URL Allow-List (`uri_allow_list`):**
  - `https://www.rhythmzzdance.com/**`
  - `https://rhythmzzdance.com/**`
  - `https://rhythmzz-dance-academy.vercel.app/**`
  - `https://rhythmzz.in/**`
  - `http://localhost:4000/**`
  - `http://127.0.0.1:4000/**`
  - `http://localhost:3050/**`
  - `http://127.0.0.1:3050/**`
  - `http://localhost:3000/**`
- **Custom SMTP (Brevo):**
  - `smtp_host`: `smtp-relay.brevo.com`
  - `smtp_port`: `587`
  - `smtp_user`: `89b517001@smtp-brevo.com`
  - `smtp_sender_name`: `Rhythmzz Academy of Dance`
  - `smtp_admin_email`: `adityaownseverything@gmail.com` *(update in Supabase SMTP settings if switching sender to `rhythmzzdance@gmail.com` or a verified domain sender)*
  - `rate_limit_email_sent`: `30`/hr (`smtp_max_frequency: 5`s)
- **Templates & Subjects:** All 13 Rhythmzz HTML email templates and subjects active (`MAILER_TEMPLATES_* = true`, `MAILER_SUBJECTS_* = true`). Security notification emails remain toggled off in Supabase until explicitly desired.

---

## 4. Verification Performed

- **Brevo SMTP Handshake:** `smtp-relay.brevo.com:587` (`STARTTLS` + `AUTH LOGIN`) returned `235 2.0.0 Authentication succeeded`.
- **Live Unmocked Email Dispatch (Playwright against `http://localhost:4000` + live Supabase -> Brevo SMTP):**
  - Magic Link / OTP (`POST /auth/v1/otp`) to `adityaownseverything@gmail.com`: `HTTP 200` (logged in Supabase Auth logs in `712ms`).
  - Forgot Password (`POST /auth/v1/recover`) to `adityaownseverything@gmail.com`: `HTTP 200`.
- **Automated Checks (run after final code edit):**
  - `npx tsc --noEmit`: `0` errors.
  - `npx eslint` on edited auth files: `0` errors.
  - `npm test`: `12` test files, `93/93` tests passed.
  - `E2E_BASE_URL=http://localhost:4000 node scripts/playwright-auth-e2e.mjs`: `10/10` scenarios passed (email send steps intercepted via `admin.auth.admin.generateLink` inside the automated suite; synthetic test accounts cleaned up afterward).
  - `npm run build` (`next build --webpack`): succeeded cleanly.
  - `http://localhost:4000/login` & `/auth/confirm`: `HTTP 200`.

---

## 5. Pending Next Steps for Production Go-Live

1. **Merge & Deploy Branch to `main` (Vercel):** Merge `feat/auth-simplification-and-brevo-smtp` into `main` so `/auth/confirm` (currently `404` on `https://www.rhythmzzdance.com/auth/confirm`) and the 2-tab login UI go live on production.
2. **Confirm / Upgrade Brevo Sender Domain (Recommended):** Verify whether `adityaownseverything@gmail.com` or `rhythmzzdance@gmail.com` is preferred as `smtp_admin_email` (and add `rhythmzzdance.com` DNS DKIM/DMARC records in Brevo long-term for best inbox placement).
3. **Credential Hygiene:** Rotate/revoke the temporary Supabase Personal Access Token (`sbp_...`) and Brevo API/SMTP keys shared during setup, and update Supabase SMTP password with the new Brevo SMTP key.
4. **Post-Deploy Live UAT on `https://www.rhythmzzdance.com`:** Test 1 real Magic Link / OTP login, 1 Forgot Password reset link, 1 Password login, and Google OAuth on production after Vercel finishes deploying.
