# Gmail: limits and OAuth setup

## Limits you must plan around

Values below are Google's published numbers at the time of writing; Google changes them, so check
the linked pages before relying on them.

**Account sending limits** (apply to API sends exactly like sends from the Gmail UI; rolling 24 h):

| Account type | Messages / day | Notes |
| --- | --- | --- |
| Free @gmail.com | ~500 recipients | Lower for new accounts. Exceeding it locks sending for up to 24 h. |
| Google Workspace | 2,000 messages (500 during trial) | Plus 10,000 total recipients/day and per-recipient caps. |

Source: https://support.google.com/a/answer/166852 and https://support.google.com/mail/answer/22839

**Gmail API quotas** (rarely the bottleneck for one-at-a-time sending):

- `users.messages.send` costs 100 quota units.
- Per-user rate limit: 15,000 units/minute (= 150 sends/minute).
- Per-project limit: 1,200,000 units/minute.

Source: https://developers.google.com/gmail/api/reference/quota

**Deliverability rules** (Google/Yahoo bulk-sender requirements, enforced since 2024):
SPF and DKIM on the sending domain, DMARC for 5,000+/day, one-click unsubscribe
(`List-Unsubscribe-Post`), spam complaint rate under 0.3 %. Email Engine adds the unsubscribe
headers and footer; DNS records are your responsibility.

**What Email Engine does with this:**

- Default account limit is **100/day**, interval **90 s**; the database refuses more than 2,000/day.
- Per-account limit uses a rolling 24 h window, matching Gmail.
- Campaign daily limit uses the campaign's local calendar day.
- Exactly one message per account per interval (± jitter), only inside the campaign's window.
- `429` / `rateLimitExceeded` / `userRateLimitExceeded` → account paused for 15 min.
  Daily-quota errors (`dailyLimitExceeded`, "sending limit exceeded") → paused 24 h. The
  affected message goes back to `approved`; nothing is lost and nothing is sent twice.
- **There is no "unlimited" mode.** Warm up new accounts slowly (e.g. 20/day, rising weekly).

## Connect with an app password (simplest)

No Google Cloud project, no consent screen, no 7-day token expiry. You only need the mailbox
address and a Google **app password**.

1. Turn on **2-Step Verification** for the Google account (https://myaccount.google.com/security).
   Google only offers app passwords once it is on. Workspace admins can disable app passwords for
   a domain; if the option is missing, ask the admin or use OAuth below.
2. Open https://myaccount.google.com/apppasswords, create one named "Email Engine", and copy the
   16 letters.
3. **Email accounts → Connect an email account → Gmail**, enter the address, a From name and the app
   password. Email Engine logs in to Gmail once to check it, and saves nothing if Google refuses.

How it behaves:

- Mail is sent over SMTP (`smtp.gmail.com:465`, TLS) as that mailbox, so it appears in the
  mailbox's own Sent folder and follows the same Gmail limits as the OAuth route.
- The app password is encrypted with AES-256-GCM (`ENCRYPTION_KEY`), decrypted only inside the
  worker for the length of one send, and never sent to the browser or written to logs.
- A rejected password (revoked, 2-Step Verification turned off) puts the account in
  `reauth_required`; queued work returns to `approved`. Click **Reconnect** and paste a new one.
- Daily-limit and throttling replies from Gmail pause the account exactly like the OAuth route.
  If the connection drops after the message body was sent, the message is marked failed with
  "outcome unknown" rather than retried, so nobody gets two copies.
- **Disconnect** deletes the stored password here. Also revoke it at
  https://myaccount.google.com/apppasswords: Google does not let an app revoke it for you.
- Connecting the same address with the other method replaces the old credentials.

## Knowing an account is ready

Each Gmail account card has a **Ready to send?** checklist and a **Send test email** button.

- **Gmail accepts the login**: the account is connected and active.
- **Test email accepted**: you clicked **Send test email** and Gmail took the message. It goes from
  that account to your own signed-in address, is labelled as a test, contacts no lead and never
  enters the queue. It counts as one send against Gmail's daily limit. A failure shows Gmail's
  reason, and a rejected password moves the account to reconnect-required.
- **Sending worker online**: nothing is sent unless `pnpm worker` is running.
- **From name set** (advice only): unnamed senders are more likely to land in spam.

"Ready to send" needs the first three. Reconnecting or changing credentials clears the test result,
so you test again. "Accepted" means Gmail took the message; open the test email's inbox (and spam
folder) to see where it lands.

## Create the Google OAuth client (optional)

1. Open https://console.cloud.google.com/ and create (or pick) a project.
2. **APIs & Services → Library**: enable **Gmail API**.
3. **Google Auth Platform → Branding / Audience** (older consoles: *OAuth consent screen*):
   - **User type: Internal** if every sending mailbox is in your Google Workspace. Internal apps
     need no Google verification and refresh tokens do not expire.
   - **External** if you use @gmail.com accounts. While the app is in *Testing*, add each mailbox
     under *Test users* (max 100). **Refresh tokens of External apps in Testing expire after 7
     days**, so accounts will show "Reconnect required" weekly until the app is published.
     `gmail.send` is a *sensitive* scope: publishing an External app requires Google verification.
4. **Data access / Scopes**: add
   - `https://www.googleapis.com/auth/gmail.send`
   - `openid`
   - `https://www.googleapis.com/auth/userinfo.email` (shown as `.../auth/userinfo.email` or `email`)
   No read access to mailboxes is requested.
5. **Clients → Create client → Web application**.
   - Authorized redirect URI: `${APP_URL}/api/google/callback`
     e.g. `http://localhost:3000/api/google/callback` for local use, and your HTTPS URL in production.
6. Copy the client id and secret into `.env`:

   ```
   GOOGLE_CLIENT_ID=…apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=…
   ```

7. Restart the web app and the worker. **Email accounts → Connect an email account → Sign in with Google** is now enabled.

## How the integration behaves

- Connect: authorization code flow with `access_type=offline&prompt=consent` (guarantees a
  refresh token), CSRF `state` bound to an `httpOnly` cookie.
- The callback reads the mailbox address from the `id_token` received directly from Google's token
  endpoint, then stores the refresh token encrypted (AES-256-GCM). Reconnecting the same address
  updates the existing account.
- Access tokens are refreshed shortly before expiry and cached encrypted.
- `invalid_grant` (revoked, password change, 7-day testing expiry) → account `reauth_required`;
  its queued work returns to `approved` and waits. Click **Reconnect**.
- Disconnect revokes the token at Google (`oauth2.googleapis.com/revoke`) and wipes it locally.
- Tokens are never sent to the browser and never logged.
