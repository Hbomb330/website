# Time Core browser edition

Route: `/time-core`. The homepage Time Core card has a separate **Launch Web App** link. Windows downloads, interface-preview links and `/orbit-deck` are preserved.

## Features

- Local device clock and date; selectable 12/24-hour format.
- Signal blue, red ember and quiet monochrome styles.
- Up to eight named countdowns, with pause, resume, reset and remove.
- Three-tone Web Audio alert after explicit **Enable / test sound** activation, plus a visible completion state and polite screen-reader announcement.
- Format/style preferences stored locally, with a fallback message when storage is unavailable. Countdown saving is off by default; when enabled, countdowns restore after reopening and synchronize across tabs using IndexedDB transactions.
- Responsive controls with 46px minimum control heights, visible keyboard focus and a skip link. No continuous animation or external assets.

## Browser limitations

The user must enable sound with a tap. Audio may still be blocked or suspended, and device volume/silent mode affects audibility. Alerts are in-page; no system notification permission is requested. Background throttling, device sleep and screen locks can delay execution. Timers use absolute deadlines and catch up on the next tick or visibility change; they cannot wake a device. Changing the device clock affects countdowns. Refreshing, closing or leaving the page clears session-only timers; saved timers restore on reopening. No sound can play while the tab is closed. Reset restores the initial duration and leaves it paused.

References:
- https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices
- https://developer.mozilla.org/en-US/docs/Web/API/Window/setTimeout#reasons_for_delays_longer_than_specified

## Verification and remaining device checks

### Automated smoke tests

Run locally (Node 22 recommended):

```sh
npm ci
npx playwright install --with-deps chromium
npm run check
npm run test:browser -- --project=chromium
```

Playwright starts local Wrangler using the generated `build/server/wrangler.json` production-build configuration at `127.0.0.1:4173`; run `npm run check` or `npm run build` again after app changes. It does not deploy or contact the public app. The Linux `check` job runs these steps with the `chromium` project and uploads an HTML report plus failure traces/screenshots for seven days. Open a downloaded trace with `npx playwright show-trace path/to/trace.zip`.

Coverage includes live clock ticks, both time formats, all three styles, preference retention after reload, countdown creation/pause/resume/reset/completion/removal, independent timers, zero-duration rejection, session-only timers, audio-unavailable visual completion, navigation from/to the hub and Orbit Deck, and horizontal control/page bounds at 320×720, 600×1024 and 1024×600. Runtime and console errors fail tests. Timer tests use Playwright's clock with controlled time and en-US formatting, advancing time explicitly rather than sleeping. The original seven tests use UTC; two additional fall-back cases use America/Toronto. Each test gets isolated browser storage. There are no automatic retries to conceal failures.

CI also runs all nine tests in separate `windows-latest` jobs using branded Chrome (`chrome`) and Edge (`msedge`) channels. Each job ensures its browser is installed, logs the Windows/browser versions, builds locally, and uploads a uniquely named report. Missing browsers or launch failures fail the job; they are not silently skipped. Matrix fail-fast is disabled so a failure in one browser does not cancel the other. Hosted Windows runners are not the user's physical Windows 11 PC. Silk is not automated. Viewport sizes are layout checks, not Fire 7 emulation. Controlled time cannot establish real background throttling, sleep/wake behavior, autoplay policy or audible output. The audio-unavailable test deliberately simulates a rejected AudioContext; it does not validate speakers or sound quality. Actual sound activation and audibility remain device checks.

Historical local verification for the initial Linux suite: dependency installation, `npm run check`, and test discovery passed. The built preview could not start locally because the execution environment reports `uv_interface_addresses`; no local browser pass is claimed. GitHub Actions is the execution gate for the browser suite. The earlier Cloudflare type declaration problem was fixed by merged PR #13. Build/test success is not deployment proof.

### Windows preview-server investigation (October 20, 2026)

The failed Edge trace from [run 39076173720](https://github.com/Hbomb330/website/actions/runs/39076173720) shows that the reload's `GET /time-core` returned HTTP 500 after about 6.25 seconds. Its HTML body contains `TypeError: fetch failed` in undici, `Miniflare.dispatchFetch`, and the Cloudflare Vite plugin proxy. The Clock format control was absent because the browser displayed this server error page, not because a stored preference had the wrong value. The logs alone do not identify the underlying socket/transport cause.

The browser-test server now runs the already-built Worker directly through local Wrangler, avoiding the Vite preview proxy. This retains the real Worker, server rendering, built assets and Cloudflare runtime; it does not substitute a static mock or change deployment settings. All seven functional tests, console-error checks, parallel workers and zero retries remain unchanged. CI must pass on Linux Chromium and both branded Windows browsers before merge. This correction addresses the observed preview-server failure path, without claiming a proven upstream transport bug or physical-device verification.

### Running branded browsers on Windows 11

With Chrome and Edge already installed, run:

```powershell
npm ci
npm run build
npm run test:browser -- --project=chrome --project=msedge
```

Add `--headed` to observe the tests. If a browser is missing, install it first. CI uses `npx playwright install chrome` or `npx playwright install msedge` on disposable runners; these commands can replace an existing global browser installation, so they are not part of the local instructions. Running `npm run test:browser` without a project selects all three browsers and requires all three installed.

Channel configuration follows https://playwright.dev/docs/browsers#google-chrome--microsoft-edge.

### Physical-device checks

The user reported successful Fire 7 tablet operation after PR #15. Retain that result separately from automated coverage; it does not establish Windows sound or sleep/wake behavior.

On physical Windows 11, test both Chrome and Edge. For future tablet regressions, use Fire 7 Silk in portrait and landscape:

1. Open `/time-core` directly and via Launch Web App; check that the live clock matches the device. Switch 12/24-hour format and all styles. Refresh to confirm preference retention.
2. Enable/test sound and confirm all three tones are audible. Start two named 10-second countdowns. Confirm both show Finished and alert once. Check that ordinary timer ticks are not announced by a screen reader.
3. Pause a timer, wait, then resume; verify remaining time is held while paused. Reset a running/finished timer; verify its original duration returns and it stays paused. Remove a timer. Try zero duration, invalid values and the eight-timer limit.
4. Test without enabling audio and with audio unavailable. Completion must remain visible. Refresh with timers running and confirm the documented session-only behavior with saving off, and repeat with saving on to verify restoration.
5. Background the tab and lock/unlock the tablet. Verify catch-up and document whether audible alerts are delayed or suppressed on that device.
6. Check touch and keyboard operation, no horizontal overflow at 320px/600px/1024px widths, and no browser console or hydration errors. Test restricted storage.
7. Verify all four existing Windows download URLs and interface-preview links still match main; confirm the hub and Orbit Deck render normally.
8. After a separate deployment, verify the public route directly. This PR is not confirmation of deployment.

### Toronto fall-back regression (November 1, 2026)

The two cases in `tests/browser/time-core-dst.spec.ts` independently select 12-hour and 24-hour display formats. They advance controlled browser time normally from 05:59:58 UTC across 06:00:00 UTC, asserting local 01:59:59 EDT becomes 01:00:00 EST (UTC offset changes from -04:00 to -05:00). A ten-second countdown has nine seconds remaining immediately before the transition, eight immediately after, one at 06:00:07 UTC, and finishes at 06:00:08 UTC with a visible announcement. Runtime and console errors fail these cases.

This tests an automatic timezone-offset transition, not a manual device-clock adjustment. It is automated browser coverage, not physical Windows 11 or Fire 7 testing; audible alerts, sleep/wake and background behavior still require the device checks above.

### Offline readiness and recovery (December 21, 2026 — local candidate)

- The service worker uses cache `hbomb-time-core-v3`. It validates the cached HTML and its linked hashed JS/CSS dependencies in the same cache before reporting readiness or deleting older Time Core caches. This verifies file presence and expected content types, not cryptographic integrity or every possible runtime request.
- A missing/wrong-type destination asset is repaired from a complete legacy cache before cleanup. The previous complete copy survives an interrupted migration; unrelated and future-version caches are left alone.
- Navigation still prefers the network. Network failure or HTTP 5xx falls back to a complete offline page, when available; ordinary 4xx responses remain visible.
- The installation panel rechecks readiness after opening or returning to the app; older workers that do not answer the status request yield an unverified state. Only one preparation may run at a time in a tab. A failed update reports when a previous valid copy is still available. Browser/device installation remains a separate check.

Run dependency-free mocked service-worker regressions with:

```sh
node --test tests/local/time-core-offline.test.mjs
```

Then run the production build and existing Playwright suite on a real local checkout. Confirm offline launch and status after closing/reopening, an offline refresh after preparation, and a simulated failed update. In Chrome/Edge DevTools use Application > Service Workers and Cache Storage. Use a separate localhost browser profile; do not remove live-site data. A healthy cache can still be evicted by the browser. Keep the live app and Worker unchanged until separately approved.
