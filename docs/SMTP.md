# Connecting an address on your own domain

Use this for a mailbox like `info@yourcompany.com` that is **not** a `gmail.com` address.
On **Email accounts**, choose **Connect an email account → Company email**.

> Mailbox hosted by **Google Workspace**? Choose **Gmail** instead. It already knows
> Google's server (see [GMAIL.md](GMAIL.md)). Workspace admins can switch app passwords off
> (Admin console → Security → Authentication → 2-Step Verification).

## Sending from an alias

If `info@yourcompany.com` is only an **alias** of another mailbox (for example `someone@otherdomain.com` on
Google Workspace), the alias has no login of its own: app passwords belong to the real mailbox.

1. Sign in to Google as the **real mailbox** and create an app password at myaccount.google.com/apppasswords.
2. Make sure the alias is listed under Gmail → Settings → Accounts → **Send mail as** for that mailbox.
   Without it, Gmail silently rewrites the From address to the real mailbox.
3. Here: **Connect an email account → Company email**, address = the alias, **Google / Gmail** quick-fill
   (`smtp.gmail.com`, 465), **Username = the real mailbox's address**, password = its app password.
4. Press **Send test email** and check that the message arrives *from the alias*, not the real mailbox.

## What you need from your email host

Look for "email client settings", "SMTP settings" or "outgoing mail server" in your host's help.

| Field | What to enter |
| --- | --- |
| Outgoing mail server | e.g. `smtp.zoho.com`, `mail.privateemail.com`, or `mail.yourcompany.com` for cPanel hosting. A name, not an IP address. |
| Port | **465** (secure from the start) or **587** (upgrades to secure). 2525 is also accepted. Port 25 is not offered. |
| Username | Usually the full address. Leave it blank to use the address. Fill it in only if your host says otherwise. |
| Password | The mailbox password, or an app/SMTP password if your host issues one separately. |

Quick-fill buttons set the server and port for Zoho, Namecheap, Hostinger, GoDaddy and Microsoft 365. They
are only a starting point: check them against your host's own page.

## How it is protected

- The login is checked with the server **before anything is saved**. A wrong password or server stores nothing.
- The connection is always encrypted. If a server will not upgrade to TLS, the app gives up before sending the login.
- The password is encrypted at rest (AES-256-GCM, `ENCRYPTION_KEY`), decrypted only to send, and never
  returned to the browser or written to a log.
- IP addresses and internal host names are refused, so the form cannot be used to probe your own network.

## Knowing it works

After connecting, press **Send test email** on the account card. "Ready to send" needs the login accepted, a
test email accepted by the server, and the worker running. "Accepted" means the server took the message, not
that it reached an inbox: open the receiving inbox and its spam folder to see where it landed.

## Things to know

- **Limits are your host's, not Gmail's.** Many shared hosts allow only a few hundred messages an hour or a
  few thousand a day. Set the account's daily limit and spacing under **Name and limits** to stay inside your plan.
- **Sent folder.** Gmail files a copy of every message in Sent. Other hosts usually do not when you send over SMTP,
  so replies and sent mail will not appear in your webmail's Sent folder.
- **Deliverability** depends on your domain: publish SPF and DKIM records for the host you send through, and a
  DMARC record. Without them, mail from a new domain often goes to spam whatever the content.
- **Microsoft 365** often blocks SMTP sign-in by default. An admin must allow "Authenticated SMTP" for the mailbox.
