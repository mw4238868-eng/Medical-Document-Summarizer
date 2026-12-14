# Server update (adds the /api/ai route)

What is in this folder:

- `server.js`: replace your old `server.js` with this one. It adds the `/api/ai` route (Gemini proxy), the `x-app-token` check, and allows the `x-app-token` header in CORS. Everything else is the same as before.
- `.env.local.example`: copy it to `.env.local` (next to `server.js`) and fill in your Gemini key and model names.
- `.gitignore`: keeps `.env.local` and `documents.db` out of GitHub. Merge it with yours if you already have one.

How to run:

1. Replace `server.js`, then create `.env.local` from the example.
2. Use Node.js 22 or newer (needed for `node:sqlite`).
3. Run `node server.js` and open http://localhost:4000
4. Run the app with `npx expo start`. If you use a token, `EXPO_PUBLIC_APP_TOKEN` must be the same as `APP_TOKEN`.

Restart the Expo app after changing `.env.local`.
