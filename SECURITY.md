# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue or include real analytics, cookies, tokens or Studio responses; steps to reproduce with `plaudo-yt serve --demo` are enough. Expect a first answer within a week; with the fix, the report becomes a security advisory, with credit if you want it.

## The model

- The server listens on `127.0.0.1` only, checks the `Host` header and refuses cross-site requests.
- Anything that acts (a capture, a sign-in, accepting the notice, a settings change) needs the install token or a one-time nonce that only the dashboard's own pages can get; `serve --no-capture-button` turns these off.
- You sign in by hand; the tool never types or stores a password. The saved session file is owner-only, and whoever can read it can act as the signed-in account.
- `plaudo-yt mcp` opens no port, reads the database read-only and never reads the session.

Details: [docs/server-security.md](docs/server-security.md).

## What leaves the machine

Studio requests with the saved session, cookie refreshes to Google's sign-in service, the channel picture and video thumbnails (downloaded without cookies), one unauthenticated request to `api.github.com` from `serve` for the repository's public star count (kept for 6 hours), and during a sign-in whatever the Chrome window loads, the account's channel list included. Nothing goes to the project. An AI client connected to `plaudo-yt mcp` sends the tools' answers to its model provider.

## In scope

Anything that breaks the model or sends more than the list above: a web page, extension or another machine reading data, starting an action or getting a nonce; anything reaching the Chrome DevTools port of the tool's profile; a secret written anywhere but its own file; a cookie sent to a host other than `studio.youtube.com` and `accounts.google.com`, or over plain `http`; the Google account's name, email or tokens kept from the channel list; a crafted Studio answer or database running code or writing outside the data folder.

## Out of scope

Other programs running as your OS user (they can read the data folder), another OS user beyond the [shared-machine caveat](docs/server-security.md#caveat-for-shared-machines), and whether use is allowed under YouTube's Terms of Service ([TERMS-NOTICE.md](TERMS-NOTICE.md)).

## Supported versions

Only the newest release gets security fixes.
