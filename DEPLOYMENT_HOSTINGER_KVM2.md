# Hostinger KVM 2 VPS Deployment Guide

This guide deploys the EMBR3 IIS Transaction Monitoring app on Ubuntu 24.04 using Nginx, PM2, Node.js, and MongoDB Atlas or another secured MongoDB endpoint.

Server seen in the VPS terminal:

- OS: Ubuntu 24.04 LTS
- Public IPv4: `72.61.125.232`
- App layout: Vite frontend + Express API

Use a real domain with HTTPS for production. Cookies should only use `COOKIE_SECURE=true` after HTTPS is active.

## 1. Basic Server Hardening

SSH into the VPS as `root`, then update packages:

```bash
apt update
apt upgrade -y
reboot
```

After reconnecting, create a non-root deploy user:

```bash
adduser deploy
usermod -aG sudo deploy
```

Add your SSH public key for the deploy user:

```bash
mkdir -p /home/deploy/.ssh
nano /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
chmod 700 /home/deploy/.ssh
chmod 600 /home/deploy/.ssh/authorized_keys
```

Enable firewall rules:

```bash
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw enable
ufw status
```

Recommended SSH hardening after confirming deploy-user login works:

```bash
nano /etc/ssh/sshd_config
```

Set or confirm:

```text
PermitRootLogin no
PasswordAuthentication no
PubkeyAuthentication yes
```

Restart SSH:

```bash
systemctl restart ssh
```

## 2. Install Runtime Packages

Log in as `deploy`:

```bash
ssh deploy@72.61.125.232
```

Install Node.js LTS, Git, Nginx, and PM2:

```bash
sudo apt update
sudo apt install -y git curl nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2
node -v
npm -v
pm2 -v
```

If the server-side IIS browser automation is used, install Playwright dependencies after installing server packages:

```bash
cd /var/www/embr3-iis-monitoring/server
npx playwright install --with-deps chromium
```

## 3. Clone The Repository

```bash
sudo mkdir -p /var/www
sudo chown deploy:deploy /var/www
cd /var/www
git clone YOUR_GITHUB_REPO_URL embr3-iis-monitoring
cd embr3-iis-monitoring
```

For private GitHub repositories, use a deploy key or GitHub fine-grained token. Do not paste long-lived personal tokens into shell history.

## 4. Configure Environment Variables

Create the server environment file:

```bash
cd /var/www/embr3-iis-monitoring/server
nano .env
```

Use this template and replace placeholders:

```env
NODE_ENV=production
MONGO_URI=mongodb+srv://USERNAME:PASSWORD@HOST/DATABASE?retryWrites=true&w=majority
MONGO_URI_HRPMS=mongodb+srv://USERNAME:PASSWORD@HOST/HRPMS_DATABASE?retryWrites=true&w=majority
# This box hosts several EMB APIs. Port 5000 belongs to embr3-hr-api; the IIS
# API runs on 5100. Confirm with `ss -lptn | grep -i node` before choosing.
PORT=5100
HOST=127.0.0.1
CLIENT_URL=https://YOUR_DOMAIN
JWT_SECRET=REPLACE_WITH_64_PLUS_RANDOM_CHARS
JWT_EXPIRES_IN=7d
COOKIE_SECURE=true
RESET_TOKEN_MINUTES=15
EMAIL_HOST=your-email@gmail.com
EMAIL_APP_PASSWORD=your-app-password
EMAIL_FROM_NAME=EMBR3 IIS Monitoring System
```

Generate a strong JWT secret:

```bash
openssl rand -base64 64
```

Protect the `.env` file:

```bash
chmod 600 /var/www/embr3-iis-monitoring/server/.env
```

Create the frontend environment file:

```bash
cd /var/www/embr3-iis-monitoring/front-end
nano .env.production
```

```env
VITE_API_URL=https://YOUR_DOMAIN/api
```

If deploying temporarily by IP without HTTPS, use:

```env
VITE_API_URL=http://72.61.125.232/api
```

For IP-only HTTP testing, also set `COOKIE_SECURE=false` in `server/.env`. Switch it back to `true` once HTTPS is enabled.

## 5. Install Dependencies And Build

Install server dependencies:

```bash
cd /var/www/embr3-iis-monitoring/server
npm install
npm run check
```

Install frontend dependencies and build static files:

```bash
cd /var/www/embr3-iis-monitoring/front-end
npm install
npm run lint
npm run build
```

## 6. Start The API With PM2

```bash
cd /var/www/embr3-iis-monitoring/server
pm2 start server.js --name embr3-iis-api
pm2 save
pm2 startup systemd
```

Run the command printed by `pm2 startup systemd`, then verify:

```bash
pm2 status
pm2 logs embr3-iis-api --lines 80
curl http://127.0.0.1:5100/api/health

# Confirm gzip is active. /api/health is under the 1 KB threshold and is
# deliberately NOT compressed, so measure a real payload instead.
# Expect roughly 30 KB gzipped against 750 KB plain.
curl -s -o /dev/null -w 'gzip:  %{size_download} bytes\n' -H 'Accept-Encoding: gzip' http://127.0.0.1:5100/api/dashboard/public
curl -s -o /dev/null -w 'plain: %{size_download} bytes\n' -H 'Accept-Encoding: identity' http://127.0.0.1:5100/api/dashboard/public
```

### IIS data snapshot

The API keeps a gzipped copy of the IIS transaction snapshot at
`server/.cache/iis-base-snapshot.ejson.gz` (a few MB; override the folder with
`IIS_SNAPSHOT_DIR`). On restart it loads this file and fetches only the rows
that changed from MongoDB, instead of re-downloading all ~50k rows — a full
read over the Atlas link takes minutes. The very first start after deploying
this (or after deleting the file) still does one full read; during it the
dashboard answers "still loading, try again in a minute" rather than a 504.

```bash
pm2 logs embr3-iis-api --lines 50 --nostream | grep iis-cache   # "full sync" once, then "incremental sync"
ls -lh /var/www/embr3-iis-monitoring/server/.cache/
```

Deleting the folder is always safe; it only forces the next start to do a full read.

## 7. Configure Nginx

Create an Nginx site:

```bash
sudo nano /etc/nginx/sites-available/embr3-iis-monitoring
```

For a domain:

```nginx
server {
    listen 80;
    server_name YOUR_DOMAIN www.YOUR_DOMAIN;

    root /var/www/embr3-iis-monitoring/front-end/dist;
    index index.html;

    client_max_body_size 80m;

    location /api/ {
        proxy_pass http://127.0.0.1:5100/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

For IP-only temporary testing, use:

```nginx
server {
    listen 80;
    server_name 72.61.125.232;

    root /var/www/embr3-iis-monitoring/front-end/dist;
    index index.html;

    client_max_body_size 80m;

    location /api/ {
        proxy_pass http://127.0.0.1:5100/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Enable the site:

```bash
sudo ln -s /etc/nginx/sites-available/embr3-iis-monitoring /etc/nginx/sites-enabled/embr3-iis-monitoring
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

## 8. Enable HTTPS

Point your domain DNS A record to `72.61.125.232`, then install Certbot:

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d YOUR_DOMAIN -d www.YOUR_DOMAIN
```

After HTTPS is active, confirm these values:

```env
CLIENT_URL=https://YOUR_DOMAIN
COOKIE_SECURE=true
```

Then restart the API:

```bash
pm2 restart embr3-iis-api --update-env
```

## 9. Deploy Future Changes (CI/CD + Versioning)

Deploys are automated with GitHub Actions and driven by version tags. Do not
`git pull` on the server any more: it now sits on a release tag (detached HEAD).

- `.github/workflows/ci.yml` runs on every push to `main` and every pull request:
  API `npm ci`, `npm run check` and a module-import smoke test; front-end
  `npm ci`, `npm run lint` and `npm run build`.
- `.github/workflows/deploy.yml` runs when a `vX.Y.Z` tag is pushed. It re-runs
  CI on the tag, checks that the tag matches both `package.json` versions, SSHes
  to the VPS to run `scripts/deploy.sh`, then publishes a GitHub Release.
- `scripts/deploy.sh` checks out the tag, runs `npm ci` and `npm run check`,
  builds the front-end into `dist.next/` while the live `dist/` keeps serving,
  swaps it in, restarts PM2 and waits for `/api/health` to report the new
  version. If any step fails it restores the previous release and restarts the
  API on it. Every run is logged to `~/.embr3-iis-deploy/history.log`.

### Cut a release

Versions follow semantic versioning: `patch` for fixes, `minor` for new
features, `major` for breaking changes.

```bash
git checkout main && git pull
node scripts/bump-version.mjs minor     # or patch / major / 1.4.0
git push origin main --follow-tags      # starts the Deploy workflow
```

`bump-version.mjs` sets the same version in `front-end/` and `server/`
(`package.json` and `package-lock.json`), adds a `CHANGELOG.md` entry from the
commits since the previous tag, commits `chore(release): vX.Y.Z` and creates
the annotated tag. Nothing leaves your machine until the `git push`.

The running version is shown in the app footer and at `/api/health`.

### Roll back

GitHub > Actions > **Deploy** > **Run workflow** > enter an earlier tag (for
example `v1.0.0`). The same pipeline redeploys that release.

### One-time setup

1. **Deploy key.** On the VPS, as the user that owns the PM2 process:

   ```bash
   ssh-keygen -t ed25519 -N "" -C "github-actions-deploy" -f ~/.ssh/github_actions_deploy
   cat ~/.ssh/github_actions_deploy.pub >> ~/.ssh/authorized_keys
   chmod 600 ~/.ssh/authorized_keys
   cat ~/.ssh/github_actions_deploy        # copy this for VPS_SSH_KEY, then:
   rm ~/.ssh/github_actions_deploy
   ```

2. **Host key.** From a machine that already trusts the server:

   ```bash
   grep 72.61.125.232 ~/.ssh/known_hosts   # copy for VPS_KNOWN_HOSTS
   ```

3. **GitHub secrets.** Repo > Settings > Secrets and variables > Actions >
   New repository secret:

   | Secret            | Value                                     |
   | ----------------- | ----------------------------------------- |
   | `VPS_HOST`        | `72.61.125.232`                           |
   | `VPS_USER`        | the PM2 owner from step 1                 |
   | `VPS_SSH_KEY`     | the private key printed in step 1         |
   | `VPS_KNOWN_HOSTS` | the line(s) from step 2                   |

   Optional **variables** (Variables tab), defaults shown:
   `APP_DIR=/var/www/embr3-iis-monitoring`, `PM2_NAME=embr3-iis-api`,
   `HEALTH_URL=http://127.0.0.1:5100/api/health`, `VPS_PORT=22`, and `APP_URL`
   (the public URL, linked from each deployment).

4. **Optional approval gate.** Settings > Environments > `production` >
   Required reviewers. Each deploy then waits for a click before it touches the
   VPS. The environment appears after the first deploy run.

The server keeps its own `server/.env` and `front-end/.env.production`; they
are not in git and the pipeline never touches them.

## 10. Health Checks

API:

```bash
curl https://YOUR_DOMAIN/api/health
pm2 status
pm2 logs embr3-iis-api --lines 100
```

Nginx:

```bash
sudo systemctl status nginx
sudo tail -n 100 /var/log/nginx/error.log
```

Application checks:

- Login works.
- Settings theme saves after logout/login.
- Excel upload reports new, refreshed, and skipped rows.
- Dashboard totals and average days update after an IIS extraction upload.
- IIS Transaction Monitoring and IIS Accounts pages reload fresh data after upload.

## 11. Security Notes

- Do not commit `.env`, database URLs, email app passwords, or JWT secrets.
- Use a non-root deploy user for normal operations.
- Keep MongoDB network access restricted to trusted IPs when possible.
- Keep `COOKIE_SECURE=true` in HTTPS production.
- Keep `client_max_body_size 80m` aligned with the API upload limit.
- Run `apt update && apt upgrade -y` regularly and reboot when Ubuntu requires it.
- Use PM2 logs for app errors, not browser-exposed debug output.

## 12. Manual Deploy From The VPS Terminal (fallback)

Use this only if GitHub Actions is unavailable. It runs the same script as the
pipeline, including the automatic rollback:

```bash
cd /var/www/embr3-iis-monitoring
git fetch --tags origin
bash <(git show vX.Y.Z:scripts/deploy.sh) vX.Y.Z

pm2 status
curl http://127.0.0.1:5100/api/health    # reports "version":"X.Y.Z"
tail -n 5 ~/.embr3-iis-deploy/history.log
```

Nginx serves `front-end/dist` straight from disk, so it needs no reload after
a deploy.