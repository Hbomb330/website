# Time Core deployment handoff

[Time Core](https://hbombrg2.com/time-core) is live on Cloudflare Worker `website`, version `439e385b-8660-4fc1-91b2-8d3dff1aa7ee`, serving 100% of production traffic. [PR #24](https://github.com/Hbomb330/website/pull/24) merged as `c50ca62` with offline cache recovery and opt-in countdown saving. The Worker’s Git integration is disconnected.

## Next manual deployment

1. Check out the intended commit in `Hbomb330/website` and confirm its CI is green. Run `npm ci` and `npm run check` to validate and build it locally.
2. Upload it with `npx wrangler versions upload --config build/server/wrangler.json --name website`. Save the returned version ID. This step leaves production traffic on the current version.
3. When ready to go live, run `npx wrangler versions deploy NEW_VERSION_ID@100% --name website`, replacing `NEW_VERSION_ID` with the uploaded ID.
4. Run `npx wrangler deployments list --name website` to confirm the active version. On the live page, verify offline preparation and reopening, then check that countdown saving is off by default and restores timers when enabled. [Wrangler version commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/#versions)
