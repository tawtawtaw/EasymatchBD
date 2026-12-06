# Rollback / withdraw a live release (Railway)

EasymatchBD **web** and **api** deploy from GitHub `master`. Withdrawing a bad release means putting a known-good build back on Railway. **Database migrations are not undone automatically.**

Related: [RAILWAY_DEPLOYMENT.md](./RAILWAY_DEPLOYMENT.md).

## Before every release

1. Note the current good commit on `master` (`git log -1 --oneline` or GitHub).
2. Prefer shipping API first, then web.
3. After API deploy, check logs for `prisma migrate deploy` and any `schema is in place` ensure lines.
4. Smoke before announcing: `/api/v1/health`, member OTP login, `/en/browse`, one Admin/VO tab.

## Option A — Git revert (preferred)

Keeps history honest and matches what Railway will build next.

```bash
# From repo root, on master
git fetch origin
git log --oneline -15          # find the last good commit / bad commit(s)

# Revert one commit
git revert --no-edit <bad-commit-sha>
git push origin master

# Or revert a contiguous range (oldest..newest of the bad set)
git revert --no-edit <oldest-bad>^..<newest-bad>
git push origin master
```

Wait for **API** and **web** Railway redeploys. Then re-run the smoke checks above.

Avoid `git push --force` to `master` unless the team explicitly agrees (rewrites shared history).

## Option B — Redeploy a previous Railway deployment (fast)

Use when live is broken and you need the old image immediately.

1. Railway → **API** service → **Deployments**
2. Open the last **healthy** deployment (before the bad one)
3. **Redeploy** that deployment
4. Repeat for **web** if the bad release included frontend changes

Then fix `master` with Option A so the next git push does not redeploy the broken code again.

## What rolls back vs what does not

| Item | On rollback |
|------|-------------|
| API / web **code** | Reverts with redeploy |
| Railway **env vars** | Unchanged — undo manually if you changed them for the release |
| **Prisma migrations** already applied | Stay on Postgres |
| **Data** created by the new release | Stays (new users, reviews, etc.) |
| Startup **schema ensure** DDL | Columns/types already added stay |

Old code usually still runs against additive migrations (new nullable columns / enums). Do **not** casually drop columns or reverse migrations on production unless you have a reviewed down-migration plan.

## If the failure is schema / migrate related

1. Prefer a **forward fix** (ensure DDL at startup, safer Prisma `select`s) over schema rollback.
2. Confirm API start logs: migrate success or ensure messages.
3. In Railway API **Shell** (only if needed):

```bash
cd apps/api && npx prisma migrate deploy
```

Use `DIRECT_URL` / session pooler for DDL when the transaction pooler rejects `ALTER TYPE`.

## Env vars changed for a release

If you added or changed variables for the release (example: `RESEND_API_KEY`, `STAFF_EMAIL_FROM`, `EMAIL_OTP_ALLOW_UNKNOWN_COUNTRY`):

1. Railway → API (and web if needed) → **Variables**
2. Restore previous values or remove temporary flags
3. Redeploy the affected service

## After rollback

- [ ] API health `https://api.easymatchbd.com/api/v1/health`
- [ ] Web health `https://easymatchbd.com/api/health`
- [ ] Member phone OTP sign-in
- [ ] Public browse search
- [ ] Admin or VO login + one Interests/Profiles action
- [ ] `master` matches the code that is live (Option A if you used Option B)
