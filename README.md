# EMBR3 IIS Monitoring System

Corporate IIS transaction monitoring starter with a React Vite frontend and an Express/MongoDB authentication API.

## Project Structure

- `front-end/` - React, Vite, Ant Design, SweetAlert2, and animated dashboard UI.
- `server/` - Express API, MongoDB connection, email-based password recovery, and secure cookie auth.

## Quick Start

1. Install dependencies in both folders:
   ```bash
   cd front-end && npm install
   cd ../server && npm install
   ```
2. Configure `server/.env` from `server/.env.example`.
3. Start the API:
   ```bash
   cd server && npm run dev
   ```
4. Start the frontend:
   ```bash
   cd front-end && npm run dev
   ```

The frontend defaults to `http://localhost:5173` and the API defaults to `http://localhost:5000`.

## Releases And Deployment

Production deploys are tag-driven (GitHub Actions → Hostinger VPS):

```bash
node scripts/bump-version.mjs minor     # patch | minor | major | X.Y.Z
git push origin main --follow-tags
```

CI runs on every push and pull request. Setup, rollback and the manual
fallback are in [DEPLOYMENT_HOSTINGER_KVM2.md](DEPLOYMENT_HOSTINGER_KVM2.md#9-deploy-future-changes-cicd--versioning).
Release notes are in [CHANGELOG.md](CHANGELOG.md).

## Security Notes

- Database and email credentials stay in `server/.env` and are never exposed to React.
- Authentication uses signed httpOnly cookies instead of storing tokens in localStorage.
- Frontend localStorage is limited to encrypted, non-sensitive UI/session display state.
- Password reset tokens are stored as hashes and expire automatically.
