# mySchlawgs backend

ASP.NET Core 10 + PostgreSQL, with username/password accounts, cookie sessions, profile pictures, and animal photo sharing.

## Local setup

For PostgreSQL through Docker, follow the [Docker setup in the root README](../README.md#docker-database-recommended-for-local-development).
`npm run dev:docker` supplies the Docker connection and applies migrations
without changing your saved connection string. The instructions below are
for an existing PostgreSQL installation.

Configure the existing database connection using .NET user secrets from `backend`:

```powershell
dotnet user-secrets set "ConnectionStrings:Postgres" "Host=localhost;Port=5432;Database=myschlawgs;Username=postgres;Password=YOUR_PASSWORD"
```

From the workspace root, apply migrations and run the API:

```powershell
$env:ASPNETCORE_ENVIRONMENT = 'Development'
dotnet tool restore
dotnet build backend/backend.csproj -c Release
dotnet tool run dotnet-ef database update --project backend/backend.csproj --configuration Release --no-build
dotnet run --project backend/backend.csproj
```

The default HTTP address is http://localhost:5005. Existing photos are preserved by the account migration and appear without an owner. New uploads require a login.

## Accounts

- Usernames: 3–30 ASCII letters, numbers, or underscores; case-insensitive uniqueness and login.
- Passwords: 8–128 characters at registration, hashed with ASP.NET Core's salted PasswordHasher. Plaintext passwords are never stored.
- Registration signs the user in immediately. Signed-in users can add and verify an email through the profile menu's Verify email link. Once verified, that item becomes non-clickable `Verified Email: j***e@gmail.com` (first and last local-part characters, always three stars). The entry form and further email changes are disabled. Email verification is optional; existing accounts keep working.
- HttpOnly, SameSite=Strict cookies last seven days; production cookies require HTTPS.
- Registration and login are rate limited. Persistent deployments must preserve ASP.NET Data Protection keys so sessions survive restarts.

## API

### Resend email verification

For local development, put your sending-only Resend key in `backend/resend.local.json`:

```json
{ "Resend": { "ApiKey": "YOUR_PRIVATE_KEY" } }
```

This file is ignored by Git and loaded only in Development. Never put the key in frontend code, a NEXT_PUBLIC variable, screenshots, or chat. Restart the backend after configuring it. The default sender is `mySchlawgs <noreply@myschlawgs.lol>`; the domain must be verified in Resend. The frontend origin defaults to `http://localhost:3000` in Development.

Run `npm run db:setup` to apply the email migration, then `npm run dev:docker` to start the app. Open `http://localhost:3000/account/email`, sign in, enter an email address you control, and send the verification email. Click its link and confirm on the page. Check Resend's dashboard if delivery fails.

Production configuration uses backend environment variables `Resend__ApiKey`, `Resend__From`, and `EmailVerification__AppUrl` (the actual public HTTPS frontend origin). Buying the domain does not deploy the site: until hosting is connected, use the local URL on the same computer as the development app. Run EF migrations during deployment before starting the updated backend.

## Backend container behind an HTTPS edge

Build the .NET 10 image from the repository root. On Render, set the Dockerfile path to `backend/Dockerfile` and keep the Docker build context at the repository root.

```sh
docker build -f backend/Dockerfile -t myschlawgs-backend .
```

Use a private backend service. The hosting edge serves HTTPS and redirects public HTTP requests. The Next.js service forwards `/api` to the backend over the private network on port 8080. Set `Hosting__EdgeTerminatesHttps=true` on the backend to skip ASP.NET's own redirect on that private connection. Without this setting, Production keeps its usual HTTPS redirection. The container defaults to `ASPNETCORE_ENVIRONMENT=Production`, which requires Turnstile configuration and sets Secure session cookies.

Supply `ConnectionStrings__Postgres`, the Production CAPTCHA settings, and any Resend settings as runtime environment variables. Configure the backend pre-deploy command as `./efbundle` to apply migrations using the configured PostgreSQL connection before the API starts.

The backend sees the address of the last proxy in front of it (the Next.js service), so rate limits keyed by IP would put every visitor in one bucket. List the proxies' private networks in `Hosting__TrustedProxyNetworks__0`, `Hosting__TrustedProxyNetworks__1`, … (CIDR, e.g. `10.244.0.0/16`) to take the visitor's address from `X-Forwarded-For` instead; only hops from those networks are trusted. Left unset, nothing changes.

The keys that encrypt session cookies live in the database (`data_protection_keys`), so sign-ins survive restarts and redeploys and work with more than one backend replica.

### Container images

`.github/workflows/build-and-publish-images.yml` builds both images on every pull request (build only) and publishes them to GitHub Container Registry: a push to `beta` produces `ghcr.io/<owner>/myschlawgs-backend:beta` and `:sha-<commit>` (same for `myschlawgs-frontend`), and a `v1.2.3` tag produces `:1.2.3` and `:1.2`. The frontend image is built from `frontend/Dockerfile`; Next.js fixes its `/api` rewrite at build time, so the API address is the `PHOTO_API_URL` build argument (default `http://backend:8080`). Both images run as a non-root user.

Verification links expire after one hour, are single-use, and are replaced by a new request. Only their SHA-256 hashes are stored. Sending is limited to once per minute and five requests per account per hour. A replacement email does not change the verified address until confirmed. Confirmed addresses are unique across accounts. Emails are available only through authenticated email settings, never public profile responses.

### Password recovery

The Forgot password? link appears directly beneath the password field in both login and signup. `/forgot-password` accepts a previously verified email and the existing CAPTCHA. POST `/api/auth/forgot-password` returns the same confirmation for unknown, pending, and verified addresses. Delivery is asynchronous to avoid revealing an account through provider response timing. Requests are limited to five per IP per hour and one email per account every 30 minutes. Only the latest reset link works, for 30 minutes. Emails use the same Resend settings as verification.

`/reset-password` reads a token from the email link's URL fragment and removes it from the address bar. POST `/api/auth/reset-password` accepts `userId`, `token`, `password`, and `confirmPassword`. Both passwords must match and meet the existing 8–128 character policy. A successful reset hashes the new password, consumes the reset token, invalidates pending email changes and all existing sessions, and queues a password-change notification. It does not automatically log in. Changing a verified email also revokes outstanding password reset links. Accounts without a verified address cannot use email recovery.

Delivery uses a bounded in-memory queue. Pending messages are lost on restart, and failed deliveries are logged without secrets; the user can request another link. Use a durable outbox before requiring guaranteed delivery across restarts or provider outages. Neither message logs nor API responses contain reset tokens. Existing cookies without a session-version claim remain valid until the account's first password reset.

Tests: `dotnet run --project tests/SmokeTests.csproj -c Release -- --email-only` tests mail payloads with a fake provider. `--password-reset-only http://localhost:5019` runs database/API checks against a test server with Development CAPTCHA disabled; it creates and cleans up its own fixture and does not need real mail delivery.

Endpoints: authenticated GET/POST `/api/account/email` (POST body `{ "email": "..." }`), and POST `/api/auth/verify-email` (`{ "userId": "...", "token": "..." }`). All POSTs require the existing `X-Schlawgs-Request: 1` header. No email is sent during registration.

All POST/PATCH requests require `X-Schlawgs-Request: 1`. Browser traffic uses the frontend's same-origin `/api` proxy; cross-origin writes are not enabled.

| Method | Path | Body / behavior |
| --- | --- | --- |
| POST | /api/auth/register | JSON username, password; returns account and sets cookie |
| POST | /api/auth/login | JSON username, password; returns account and sets cookie |
| GET | /api/auth/me | Current account, or 401 |
| POST | /api/auth/logout | Clears cookie |
| GET | /api/photos | Public feed metadata with owner, avatar, and description |
| GET | /api/photos/{id} | Public image bytes |
| POST | /api/photos | Authenticated multipart upload; repeated files and descriptions fields, in matching order |
| PATCH | /api/photos/{id} | Owner only; JSON description |
| PATCH | /api/posts/{id}/comments/{commentId} | Comment author only; JSON body, 1–2,000 characters; works for comments and replies |
| PUT / DELETE | /api/posts/{id}/comments/{commentId}/reaction | Set JSON kind (`like`, `love`, or `laugh`), or remove your reaction |
| POST | /api/profile/photo | Authenticated multipart upload with one image; returns updated account |

Uploads support JPEG, PNG, GIF, and WebP, with signature checks. Up to 10 photos per batch, 10 MB per file, 50 MB combined. Each description is optional (send an empty field) and limited to 2,000 characters. Invalid batches save nothing. Profile images are excluded from the feed. Images are stored in PostgreSQL bytea columns. The initial feed returns all metadata; pagination and object storage are future scaling work.

All new post, profile, and animal-picture uploads are decoded and re-encoded
with Magick.NET before storage. This strips EXIF/GPS, XMP, IPTC, ICC profiles,
comments, and trailing data. EXIF orientation is applied first; embedded color
profiles are converted to sRGB before removal. GIF/WebP frame timing and loop
counts are preserved. Stored filenames are generated from photo IDs, and
stored sizes describe the cleaned files. JPEGs are re-encoded at quality 90.
Processing rejects malformed images and limits dimensions to 16,384 per side,
200 frames, and 50 million pixels across all frames. Cleaned files must still
fit the 10 MB/file and 50 MB/batch limits. The original bytes are not saved.
Existing database images are not rewritten by this change.

Run the focused metadata checks with:

```powershell
dotnet run --project tests/SmokeTests.csproj -c Release -- --images-only
```

## Comment reactions

Comment and reply reactions allow one choice per account, with atomic replacement.
Existing `comment_likes` records are preserved as `like` by the CommentReactions
migration. Activity responses include counts by kind, the viewer's choice, and
the post author's reaction. The older `/like` endpoints remain supported.

## Report visibility

A report hides the post or comment for the reporter and sends it to the moderation
queue. Three active reports from distinct accounts hide the item from the community
until moderation review. Moderators can restore or remove the item. Restored items
remain hidden for the people who reported them. Reporting does not restrict the
author's account. Post authors can still review hidden posts in My photos and
dispute their reports or takedowns from the private reports page.

## Integration checks

With the API running, from the workspace root:

```powershell
dotnet run --project tests/SmokeTests.csproj -c Release -- http://localhost:5005
```

The checks use the configured development database, create unique temporary users/photos, verify account and upload behavior, and delete only their own test data in a finally block. Pass http://localhost:3000 to also test the frontend proxy.

The PhotoUploadBatches migration adds nullable BatchId and BatchPosition to photos. New uploads share a batch ID and preserve selection order; the feed includes both fields so clients can reconstruct carousels. Legacy photos retain null batch IDs.
