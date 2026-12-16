# Rhythmzz Academy — Handoff Summary

**Date:** 16 December 2026  
**Source Report:** `Rhythmzz_website_required_action-Tests_failed_doc_(2).docx`  
**Branch:** `fix/consolidated-bug-report-handoff`

---

## 1. What’s Done (Code & Local Verification)

All **12 functional issues** from the consolidated bug report have been fixed in the application codebase and verified locally (`npx tsc --noEmit`, `npm test` — 93/93 passing across 12 test files, ESLint on all modified files — 0 errors, `npm run build` — clean Next.js 16.3.2 build, live `next start` smoke checks, and headless Chrome UI verification):

1. **Custom & Discounted Payment Links + Partial Fee Payments**
   - Admin can generate customized or partial payment links (`/pay/[token]`) with optional standard-fee comparison and notes in Admin Fees (`Create Payment Link`).
   - Built public checkout at `/pay/[token]` wired to PhonePe PG v2; payment completion automatically maps back to the student, generates a receipt, updates PhonePe/Admin dashboards, and supports paying remaining monthly balances in the Student Portal.
2. **Cash / Offline Payments & Official Receipts**
   - Admin offline fee entry (`Log Cash / Offline Payment`) now supports optional batch assignment, partial-payment tracking, automatic pending-to-active activation, printable/downloadable receipts (`/receipt/[id]`), WhatsApp receipt alerts + 1-click `wa.me` share buttons, and immediate display in Student Portal (`PaymentHistory`).
3. **Batch Selection, Student Assignment & Deleting Wrong/Test Logins**
   - Fixed admin batch updates by executing admin-verified mutations with service-role permissions and allowing `'pending'` students to save batch changes.
   - Added a **Quick Assign / Change Batch** control and a **Delete Wrong / Test Account** modal (cleaning dependent rows while preserving anonymized financial audit records) inside Student Detail actions, plus a `Pending` filter on the Students table.
   - Paid students without a batch can now self-select an available batch directly in `/student/classes` (`Select This Batch`) without being asked to pay again.
4. **Instructor Profile Editing**
   - Added inline **Edit Instructor** modal and `updateInstructor` server action so admin can update name, role, bio, certifications, contact details, active status, and login email without deleting the profile or breaking `auth_id` / assigned batches.
5. **Restored Gear Storefront**
   - Restored `/gear`, the homepage Merchandise showcase, navigation menu links, footer link, and pricing board disclaimer (`· Gear available separately`).
6. **Stage Reels Video Playback**
   - Added web-optimized `720×1280` H.264 MP4 files under `public/reels/r1.mp4`–`r6.mp4` (and updated `.gitignore` exceptions) with Instagram embed fallbacks and player modal controls so all 6 stage reels load cleanly across desktop and mobile without Supabase Storage egress charges.
7. **Mandatory Scrollable Terms & Conditions Gate**
   - Added scrollable Terms & Conditions modals during login/signup and a blocking `TermsPortalGate` inside `/student` and `/instructor` layouts.
   - The **Accept** button remains disabled until the user scrolls to the bottom; opening full `/terms` or `/instructor-terms` preserves draft state and shows a sticky return banner (`?returnTo=...`); acceptance timestamps and versions are recorded in user metadata and shown on `/student/terms` and `/instructor/terms`.
8. **Student & Instructor Login Overhaul, Redirection Fix & Paid Account Recovery**
   - Replaced link-only confusion with **Email + Password sign-in**, **First-Time Setup (Name + Mobile + Create Password + 6-Digit Email OTP + Scrollable Terms)**, **Quick 6-Digit Email OTP login**, **Forgot / Reset Password** (both 6-digit recovery OTP and recovery link), and **Post-Payment Password + Terms Setup** on `/enrol/success`.
   - Fixed role-based routing (`/api/auth/callback`, `src/proxy.ts`, `resolvePostLoginDestination`) so admins go to `/admin`, instructors go directly to `/instructor` (even if they sign in on `/login`), and paid students reconcile automatically by email/phone to view existing batches, fee history, and receipts without paying twice.
9. **Payment & Enrolment Confirmations + Admin Alerts**
   - Enabled automated WATI sending when configured + 1-click `wa.me` share fallbacks, WhatsApp alerts to Rhythmzz (`ACADEMY.phone`) on admissions/payments/rentals/trainer applications, and a **Recent Admissions & PhonePe Orders** panel on the Admin `Today` dashboard clearly distinguishing Paid, Created/Link Active, Pending, and Failed states.
10. **Enrolment Status & PhonePe Payment Mapping**
    - Fixed the Postgres `22P02` UUID lookup bug in `src/lib/payments/fulfill-order.ts` (`buildOrderLookupFilter`) that previously failed to match `PP_*` order IDs and left paid students stuck in `pending`.
    - Added **Payment Links & PhonePe Orders** tracking inside Admin Fees with a live `Verify PhonePe` reconciliation action.
11. **Studio Rental Approval & Payment Flow**
    - Rental submissions alert Rhythmzz WhatsApp immediately; Admin clicking **Approve Availability & Send Link** calculates/sets the fee, creates a `/pay/RENTAL_*` PhonePe link, sends WhatsApp details to the customer, and keeps booking status **`pending`** until PhonePe payment completes, after which status auto-updates to **`confirmed`** and notifies both sides.
12. **Teach With Us (Trainer Applications) Persistence & Dashboard**
    - Form submissions (including styles, experience, and demo/audition video links) now save to `enquiries` (`source: 'teach_with_us'`), trigger an instant alert to Rhythmzz, show confirmation + optional follow-up link to the applicant, and appear in a dedicated Admin **Trainer Apps** page (`/admin/trainer-applications`), Admin Enquiries source filter, and the Admin `Today` dashboard.

---

## 2. What Were the Problems Mentioned in Testing

The testing report highlighted a disconnect between the website, PhonePe gateway, student/instructor portals, admin dashboard, and WhatsApp alerts:
- No way to create custom/discounted or partial payment links for admissions.
- Manual cash entries failed to generate receipts or update student portals.
- Batch assignments failed to save, already-paid students were asked to pay again, and wrong/test accounts couldn’t be deleted cleanly.
- Editing an instructor required deleting and recreating their entire profile and login.
- The **Gears** section had been removed from the website.
- **Stage Reels** showed blank slots and wouldn’t play videos.
- **Terms & Conditions** were not presented in a mandatory scrollable window before granting portal access.
- Login claimed an OTP was sent while sending sign-in links that caused a redirect loop, lacked password creation / Forgot Password reset, failed repeat logins (especially for instructors), and failed to retrieve paid students' existing batches and receipts.
- Missing student payment confirmations, missing Rhythmzz WhatsApp/Admin alerts, and PhonePe payments leaving students stuck as **Pending** without student/batch mapping.
- Studio rental approvals marked bookings **Confirmed** immediately without sending availability confirmation or a payment link to the customer.
- **Teach With Us** applications had no database storage, no Admin dashboard visibility, and no WhatsApp notification.

---

## 3. What’s Done vs. What Is Not Done Yet

### Completed & Verified Live (Code + Live Supabase Database)
- All 12 code fixes above + migrations applied cleanly to live Supabase (`0020`, `0021`, `0022`, `0024`, plus `receipt_url` backfill on confirmed payments), email templates added under `supabase/email-templates/`, and expanded unit tests.
- Automated & live E2E verification passed:
  - `npx tsc --noEmit` (`0` errors) and `npm test` (`12` test files, `93/93` passing).
  - ESLint on all modified/new files (`0` errors) and `npm run build` (`next build --webpack`).
  - Live database checks confirming expanded `payment_orders` plans (`annual`, `custom`, `studio_rental`), multiple same-month partial `fee_payments`, `terms_accepted_at` / `terms_version` columns, `supabase_keepalive`, and `resolve_batch_switch_request_atomic`.
  - Full live headless Chrome E2E suite against built `next start` + live Supabase DB (`0` uncaught errors): verified API duplicate-pay `409` guard, Studio Rental end-time validation, all 6 Stage Reel videos + Gear store, `/pay/[token]` custom & receipt links, Student sign-in + mandatory scrollable Terms gate + DB timestamp persistence + partial balance/receipt view + paid batch self-selection + repeat sign-in, Admin Dashboard/Fees/Links/Students/Instructor Edit/Rental/Trainer Apps views, and Instructor login (`/login` & `/admin-login`) + Terms gate.

### Pending / External Operational Steps (Not Yet Done Live)
1. **Production Deployment (Vercel):** Deploy `fix/consolidated-bug-report-handoff` (or merge into `main`) to go live on `rhythmzzdance.com`.
2. **Update Supabase Auth Email Templates:** Paste the 3 OTP-enabled templates (`magic-link.html`, `confirm-signup.html`, `reset-password.html` under `supabase/email-templates/`) into Supabase Dashboard → Authentication → Email Templates so emails show 6-digit `{{ .Token }}` OTPs alongside links.
3. **Restore WATI Subscription Billing:** Live WATI API returned `403` due to an outstanding WATI invoice, blocking automated server-side WhatsApp dispatches until settled (1-click `wa.me` share buttons work immediately in the meantime).
4. **Post-Deploy Real-World UAT:** Run a real ₹10 live PhonePe checkout end-to-end webhook and verify real email OTP delivery on `rhythmzzdance.com` once deployed.
5. **Pre-existing Lint Issues in Untouched Files:** A repo-wide `npm run lint` still flags 9 pre-existing lint errors in untouched files (`src/app/student/leave/page.tsx`, `src/components/student/leave-form.tsx`, `src/components/public/programme-pricing-board.tsx`, `src/components/shared/navigation-progress.tsx`, and `src/app/(public)/syllabus/kuchipudi/page.tsx`).

---

## 4. Next Steps Checklist (Go-Live Order)

1. **Clear WATI Account Billing** in the WATI dashboard so automated WhatsApp notifications resume.
2. **Paste Email Templates** from `supabase/email-templates/` (`magic-link.html`, `confirm-signup.html`, `reset-password.html`) into **Supabase Dashboard → Authentication → Email Templates** and confirm Redirect URLs include `/api/auth/callback`, `/login`, and `/admin-login`.
3. **Deploy Branch `fix/consolidated-bug-report-handoff`** to Vercel / merge into `main`.
4. **Execute Final Production UAT** on `rhythmzzdance.com`:
   - Live ₹10 PhonePe custom link checkout → webhook receipt & Student Portal verification.
   - Real email 6-digit OTP signup + Forgot Password recovery.
   - Studio Rental availability approval → customer PhonePe payment → auto `confirmed`, plus Teach With Us alert verification.
