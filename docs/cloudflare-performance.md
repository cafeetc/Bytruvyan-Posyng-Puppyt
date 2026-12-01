# Local and Cloudflare builds

`npm run dev` runs the studio locally. `npm run build` produces the deployable
static site in `dist`, with separately cached JavaScript, CSS and fonts.
`npm run build:singlefile` retains the portable HTML export; rebuild normally
before deploying to Cloudflare. Public `/assets/puppyt` files are authored SVG
exports; only Vite's fingerprinted assets should receive immutable caching.

The checked-in Wrangler configuration targets the existing
`bytruvyan-posyng-puppyt` Worker and serves `dist` as static assets with SPA
fallback. No application server or production TAFFY findings endpoint is needed.
The local `/api/taffy/findings` endpoint is development-only.

To connect, install/run Cloudflare Wrangler and run `npx wrangler login`.
Verify the account with `npx wrangler whoami` before changing the live Worker.
After reviewing the local build and existing Worker settings, deploy with
`npx wrangler deploy`. The current release is deployed through the connected Cloudflare API when local Wrangler is not signed in. The live URL is https://bytruvyan-posyng-puppyt.2bkn29p4d2.workers.dev. The separate `bitruvian-human-puppyt` Worker is unrelated and must not be changed.

Cloudflare connector access is now verified for the existing Worker. Its
configured compatibility date is 2026-11-27, it serves static assets, and it
has no configured bindings. The CLI is optional for account inspection;
its local installation was blocked by low disk space. Browser control still
reported disabled after the user enabled it, so new visual checks remain open.

TAFFY and Pencil are off on a fresh page. Starting TAFFY disarms Pencil and the
Journey drawing path. TAFFY pauses while the page is hidden, the user is holding
a pointer, or Pencil is enabled. Mark making remains a deliberate user action.

## Verification

The source-only FK model has no synthetic joint dots, rings, spotlight, pose
aura, axis rays or automatic ground-anchor circles. Standalone source plates
5/20 and rod 21 are exported in the asset library, but are not attached at
unverified locations on the body. Contextual effect glyphs reuse the traced
Quarter paths. Legacy rendering remains available separately.

Initial Chromium runs with 4x CPU throttling, sampling a two-second idle period:

| View | Automatic TAFFY baseline | Opt-in TAFFY build |
| --- | ---: | ---: |
| Desktop browser task time | 1,043 ms | 7 ms |
| Mobile emulation browser task time | 608 ms | <1 ms |
| Desktop/mobile layout count | 53 / 47 | 0 / 0 |

These are local synthetic measurements, not guarantees for physical phones or
production traffic. Verify the authenticated deployment and test on a real
phone before closing the deployment performance work.

## Deferred archival textures

The normal build keeps the four original paper/cover traces in
`public/assets/textures`. The refined view makes no requests for them; switching
to Legacy fetches the required files. The standalone build embeds the same SVGs
as data URLs and was verified from a local file without a server.

This reduced the production JavaScript from 1,096.33 KB (348.97 KB gzip) to
752.20 KB (209.48 KB gzip). No traced geometry was simplified or discarded.
Magnetic alignment geometry is also skipped while dragging or playing motion;
it is recalculated when the model becomes idle.

## Repeatable release checks

Use Node 22.12 or newer, `npm ci`, `npm run lint`, `npm test`, and
`npm run build`. `package-lock.json` is the release dependency lock. Unused
Google GenAI, Express, dotenv and direct esbuild dependencies have been removed.
The closed-chain comparison script remains a development tool. None of these
are required by the deployed static Worker.

Install Playwright Chromium with `npx playwright install chromium`. Serve the
production build with `npm run preview -- --host 127.0.0.1 --port 4174`, then run
`POSE_URL=http://127.0.0.1:4174 npm run test:browser` and
`POSE_URL=http://127.0.0.1:4174 npm run test:smoke`. Use
`USE_CHROME_CHANNEL=1` to use an existing Chrome installation.

After `npm run deploy`, run both checks with `POSE_URL` set to the live URL.
The smoke check verifies desktop/mobile-size dragging, model switching, deferred
textures, every static asset's exact bytes and immutable caching on fingerprinted
assets. Mobile-size mouse checks do not substitute for physical touch testing.

The browser regression now checks the existing Limits and Spines controls; its
obsolete floor-snap selector was removed. The production bundle remains about
752 KB uncompressed / 210 KB gzip, with a Vite size warning. No visual geometry
was removed to silence that warning.
