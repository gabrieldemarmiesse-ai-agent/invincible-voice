# Project rules

- Every /api/* route calls `getUserContext` (src/lib/server-user.ts) and uses the caller's own keys from `user_settings`; why: each account pays for its own AI and voice usage.
- Two routes use the site's own secrets instead (src/lib/server-phonon.ts): /api/phonon-model serves the gated Phonon model with `HF_TOKEN`, and /api/phonon-voice clones a voice with `GRADIUM_CLONING_KEY`; why: the on-device voice must work without the user providing any key.
- The browser calls our API routes through `authFetch` (src/lib/auth-fetch.ts); why: routes reject requests without the user's session.
- The whole app sits behind `AuthGate` in __root (Google sign-in); why: everything is personal per account.
