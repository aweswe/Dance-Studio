# Supabase Auth Email Templates (6-Digit OTP + Link Fallback)

To display 6-digit OTP codes (`{{ .Token }}`) in user emails alongside 1-click links:

1. Open **Supabase Dashboard → Authentication → Email Templates**.
2. Paste:
   - `magic-link.html` into **Magic Link**
   - `confirm-signup.html` into **Confirm Signup**
   - `reset-password.html` into **Reset Password**
3. Ensure **Redirect URLs** under Authentication → URL Configuration includes:
   - `https://rhythmzzdance.com/api/auth/callback`
   - `https://rhythmzzdance.com/login`
   - `https://rhythmzzdance.com/admin-login`
   - `http://localhost:3000/api/auth/callback`
