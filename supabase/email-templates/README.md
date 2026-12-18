# Rhythmzz Academy — Supabase Email Templates & Auth Setup

All email templates are branded exclusively for **Rhythmzz Academy of Dance** (`rhythmzzdance.com`), display one-time OTP codes (`{{ .Token }}`) where applicable, and route verification buttons directly to **Rhythmzz's own `/auth/confirm` page** (`{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=...`) instead of `*.supabase.co`.

> Routing through `/auth/confirm` prevents corporate/Gmail/Outlook link scanners from burning single-use links before you click them, and works cleanly across browsers and devices.

---

## 1. URL Configuration (Supabase Dashboard → Authentication → URL Configuration)

- **Site URL:** `https://www.rhythmzzdance.com`
- **Redirect URLs (add all of these):**
  - `https://www.rhythmzzdance.com/**`
  - `https://rhythmzzdance.com/**`
  - `http://localhost:4000/**`
  - `http://localhost:3050/**`
  - `http://localhost:3000/**`

---

## 2. Authentication Email Templates (Supabase Dashboard → Authentication → Emails → Templates)

| Supabase Template | File to Paste | Recommended Subject Line |
| :--- | :--- | :--- |
| **Confirm sign up** | `confirm-signup.html` | `Confirm your Rhythmzz Academy account` |
| **Invite user** | `invite-user.html` | `You're invited to Rhythmzz Academy Portal` |
| **Magic link** | `magic-link.html` | `Your Rhythmzz Academy sign-in code: {{ .Token }}` |
| **Change email address** | `change-email.html` | `Confirm your new Rhythmzz Academy email` |
| **Reset password** | `reset-password.html` | `Reset your Rhythmzz Academy password` |
| **Reauthentication** | `reauthentication.html` | `Rhythmzz Academy security verification code` |

---

## 3. Security Notification Templates (Supabase Dashboard → Authentication → Emails → Security Notifications)

*(Enable whichever alerts you want active, then paste the matching HTML.)*

| Supabase Notification | File to Paste | Recommended Subject Line |
| :--- | :--- | :--- |
| **Password changed** | `security-notifications/password-changed.html` | `Your Rhythmzz Academy password was changed` |
| **Email address changed** | `security-notifications/email-changed.html` | `Your Rhythmzz Academy email address was changed` |
| **Phone number changed** | `security-notifications/phone-changed.html` | `Your Rhythmzz Academy phone number was changed` |
| **Identity linked** | `security-notifications/identity-linked.html` | `New sign-in method linked to your Rhythmzz account` |
| **Identity unlinked** | `security-notifications/identity-unlinked.html` | `Sign-in method removed from your Rhythmzz account` |
| **MFA factor enrolled** | `security-notifications/mfa-enrolled.html` | `Extra verification enabled on your Rhythmzz account` |
| **MFA factor unenrolled** | `security-notifications/mfa-unenrolled.html` | `Verification method removed from your Rhythmzz account` |

---

## 4. Sender Branding (From Name & Email)

In **Supabase Dashboard → Project Settings → Authentication → SMTP Settings**, configure Custom SMTP (e.g., Resend / Zoho / Google Workspace) with:
- **Sender name:** `Rhythmzz Academy of Dance`
- **Sender email:** e.g. `portal@rhythmzzdance.com` (or your verified domain sender)

Without custom SMTP, Supabase's built-in mailer sends from `noreply@mail.app.supabase.io`. Setting custom SMTP ensures the email **From** address and sender name also show **Rhythmzz Academy of Dance** instead of Supabase.
