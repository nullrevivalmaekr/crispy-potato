> **Postgres is off by default** (data lives in `data/db.json`); set `PG_ENABLED=1` to turn the mirror on.
>
> **Discord verification was removed.** Sign-up is free (username + password). Ignore the Discord sections below; the user named **Null** is the Owner, so create that account first on a new site.

# Putting Aquaration on a website

Aquaration is one Node.js process that saves everything (accounts, items, uploads) to a **data folder** — and also mirrors the whole database into **PostgreSQL** (live, on every save). Your accounts, items and settings are therefore safe in Postgres even if the data folder is lost.
So you need a host that gives you (1) a running Node/Docker process, and (2) a **persistent disk** for that folder.
Static hosts (GitHub Pages, Netlify, Vercel) will NOT work. Free tiers that wipe the disk will lose your uploads (though accounts survive in Postgres).

## 1. Create the Discord application (5 minutes)
1. https://discord.com/developers/applications > **New Application** > name it Aquaration.
2. **OAuth2** page: copy the **Client ID**, press **Reset Secret** and copy the **Client Secret**.
3. Under **Redirects** add exactly: `https://toxim.win/auth/discord/callback`
   (add `http://localhost:3000/auth/discord/callback` as well if you want to test locally).
4. Optional - make signup/login require your Discord server: Discord > Settings > Advanced > Developer Mode,
   right-click your server > Copy Server ID, use it as `DISCORD_GUILD_ID`.
5. Your own Discord user ID (right-click yourself > Copy User ID) goes into `ADMIN_DISCORD_IDS` so you become admin.

## 2. Environment variables
See `.env.example`. The important ones:

| Variable | Meaning |
|---|---|
| `PUBLIC_URL` | `https://toxim.win` (no trailing slash). Turns on secure cookies. |
| `DATA_DIR` | Path of the persistent disk, e.g. `/data` |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | From step 1 |
| `DISCORD_GUILD_ID`, `DISCORD_INVITE` | Optional: require membership of your server |
| `ADMIN_DISCORD_IDS` | Comma separated Discord IDs that become admin once they verify |
| `NODE_ENV=production` | Stops "first account to sign up becomes admin" |
| `TRUST_PROXY=true` | Only if a proxy (Caddy/nginx/Cloudflare) sets X-Forwarded-For |

`PORT` is read automatically (Render, Railway, Fly, Heroku set it).

## 2a. PostgreSQL (recommended, and what this install uses)
Everything you save is mirrored to Postgres on every write, and at boot the **fresher of the two copies** (Postgres vs `data/db.json`) wins — so a crash at any moment is safe. `data/db.json` is kept as the fast local cache + an offline backup.

**Local install (e.g. your machine or a VPS):**
1. Install PostgreSQL (`apt install postgresql` / the Windows installer).
2. Create the database and table:
   ```sql
   CREATE DATABASE toxim;
   \c toxim
   CREATE TABLE site_state (id int PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
   ```
3. Configure either with env vars (preferred for hosts) **or** a `pg-config.json` next to `server.js`:
   ```json
   { "host": "localhost", "port": 5432, "database": "toxim", "user": "postgres", "password": "your-password" }
   ```
   Env vars: `PGHOST` `PGPORT` `PGDATABASE` `PGUSER` `PGPASSWORD`. Set `PG_DISABLED=1` to turn the mirror off entirely.
4. `npm install` (this pulls the `pg` driver; it is a real dependency).

The deployments below set this up automatically if you point them at an existing Postgres. Backups:
`pg_dump -U postgres toxim > backup.sql` (restorable) **and** keep `data/db.json` — either one alone can resurrect the site.

If Postgres is down, the site keeps running fine on `data/db.json` and reconnects on the next write; a missing/unreachable Postgres never stops the site.

## 3a. Easiest: Railway / Render / Fly.io (Docker)
Push this folder to a GitHub repo (`data/` and `config.json` are git-ignored), create a new service from the repo
(it detects the `Dockerfile`), add the env vars above, and **attach a volume/disk mounted at `/data`**.

**Railway:** the Dockerfile must not contain a `VOLUME` line (Railway rejects it). Add the volume in the Railway dashboard instead: your service > **Volumes** > **New Volume** > mount path `/data`. Also set the variable `DATA_DIR=/data`. The container runs as root so it can write to that volume. Without a volume, accounts and uploads are wiped on every deploy.
Then point your domain at the service (they give you HTTPS automatically) and set `PUBLIC_URL` to it.

## 3b. Your own VPS (Ubuntu)
```bash
sudo apt install -y nodejs npm caddy         # Node 18+ (use nodesource if apt is older)
git clone <your repo> /opt/aquaration && cd /opt/aquaration
cp .env.example .env && nano .env            # fill in, then:
sudo tee /etc/systemd/system/aquaration.service >/dev/null <<'UNIT'
[Unit]
Description=Aquaration
After=network.target
[Service]
WorkingDirectory=/opt/aquaration
EnvironmentFile=/opt/aquaration/.env
Environment=PORT=3000 HOST=127.0.0.1 TRUST_PROXY=true
ExecStart=/usr/bin/node server.js
Restart=always
User=www-data
[Install]
WantedBy=multi-user.target
UNIT
sudo mkdir -p /var/lib/aquaration && sudo chown www-data /var/lib/aquaration   # and set DATA_DIR=/var/lib/aquaration in .env
sudo systemctl enable --now aquaration
echo 'toxim.win { reverse_proxy 127.0.0.1:3000 }' | sudo tee /etc/caddy/Caddyfile && sudo systemctl reload caddy
```
Caddy fetches the HTTPS certificate by itself.

## How Discord verification works
- **Sign up**: the form has a *Verify with Discord* button. The user approves on discord.com, comes back, and the verified
  Discord name/ID are attached to the new account. Typing an ID by hand no longer works (it is ignored).
- **Log in**: password login, or **Log in with Discord** for accounts that are linked.
- **Existing accounts** (made before this update, with self-typed Discord IDs) are marked *not verified*. When they log in
  with their password they are asked to verify once; after that they are normal. Set `DISCORD_REQUIRED=false` to make that optional.
- One Discord account can only be linked to one Aquaration account. The admin panel shows a check mark next to verified IDs.
- If no Discord keys are set, the site falls back to the old unverified text fields (handy for local testing).

## Before you open the doors
- Back up the data folder regularly (it is `db.json` + `uploads/` + `assets/`) **and** the Postgres database (`pg_dump`).
- Check that `https://toxim.win/healthz` says `ok`.
- This is a single-process app backed by Postgres + a JSON cache: great for hundreds of users, not for tens of thousands.
