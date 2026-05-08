# EMBR3 IIS Monitoring Frontend

React Vite client for the EMBR3 IIS Monitoring System.

## Stack

- React and Vite
- Ant Design layout and controls
- SweetAlert2 notifications
- Framer Motion page and dashboard animations
- Cookie-based authentication through the Express API

## Scripts

- `npm run dev` - Start the Vite dev server.
- `npm run build` - Build the production bundle.
- `npm run lint` - Run ESLint.

## Storage Policy

The app does not store auth tokens in localStorage. It stores only encrypted, non-sensitive UI/session display data through `src/utils/secureStorage.js`.
