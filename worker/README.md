# TKS ERP Worker (live staging, release 0.30.0)

This folder is the source of what runs on staging. `src/`, `public/` and `preview/` at the repository root are the older Phase 5 version and are not deployed.

It was recovered on 29 December 2026 from the deployed Cloudflare Worker because Phases 6 to 30 had never been pushed. The build is byte-for-byte identical to that deployment (hash in `release.lock.json`).

Not recovered: the original test suite, the individual migrations for Phases 6 to 30, and their commit history. If you still have them, add them.

```sh
npm run worker:build   # writes dist/worker.mjs
npm run worker:test    # release, schema and control tests
```

- `src/NN-name.js` files are joined in filename order and share one scope. Keep the number prefixes. They are not standalone modules.
- `migrations/0001_baseline_0_30_0.sql` is for new, empty databases only. Never apply it to the current staging database.
- `AUTH_PEPPER` is a Cloudflare secret. Losing it makes every stored password unusable. Never commit it.
- When a change is meant to alter the bundle, update `release.lock.json` in the same commit.
