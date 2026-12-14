# Web resource migration report: External Relations Control Tower

Generated: 2026-12-13 · Source: Power Apps Code App · Output: `Webresource/index.html` (577 KB, single file)

## Result
⚠️ **Ready to upload, with limitations.** The app's own features were transferred. The shared **Pulse sidebar** (`pulse-shared-navigation`) reads a third environment and will only show apps if its tables also exist in the environment that hosts the web resource. See "Could not transfer".

## How to upload
1. In **Live** (`https://org2f45e702.crm4.dynamics.com`), open **Solutions → your solution → New → More → Web resource**.
2. Display name: `External Relations Control Tower`. Name: `erc_controltower`. Communication deep links fall back to this name when they can't read the name from the URL (`src/data/deeplink.ts`, `WEB_RESOURCE_NAME`). Any other name works when the app is opened through its own URL.
3. Type: **Webpage (HTML)**. Upload `Webresource/index.html`. Save, then **Publish**.
4. Open it directly at `https://org2f45e702.crm4.dynamics.com/WebResources/erc_controltower`, or add it to a model-driven app's site map (Subarea → Web resource).

## Cross-environment calls
The Code App is hosted in **Code App Development** (`org998df960`, `environmentId` in `power.config.json`). It sends file and connector reads and writes to **Live**, `https://org2f45e702.crm4.dynamics.com` (`DATA_ENVIRONMENT` in `src/data/environments.ts`), through `…WithOrganization` operations:
- `src/data/dataverseFile.ts`: `PerformUnboundActionWithOrganization` (file block upload: Initialize / Upload / Commit).
- `src/data/crossEnvClient.ts`: 8 `…WithOrganization` call sites. Nothing imports this module at the moment, so it isn't in the bundle.
- `src/data/remoteDataverse.ts`: points the SDK host client at Live. Nothing imports this module either.

In the web resource, all of these go to **the environment that hosts the web resource**, through the Dataverse Web API (`/api/data/v9.2/…`). No cross-environment call is made. The smoke test confirmed that no other org is contacted.

> **Upload the web resource into Live (`https://org2f45e702.crm4.dynamics.com`).** That is where the app's data lives.
> If you upload it anywhere else (for example, Code App Development or DT New), the app reads and writes that environment's `erc_*` tables instead.

Redirected at build time:
- `src/data/environments.ts` → `Webresource/kit/shims/environments.ts`. Both `DATA_ENVIRONMENT.url` and `PUSH_ENVIRONMENT.url` become `window.location.origin`. `DATA_ENVIRONMENT.id` becomes `""`; nothing in the app reads it.

## What was converted
| Code App piece | In the web resource |
|---|---|
| `@microsoft/power-apps/data`: generated table services (`Erc_*`, `Emails`, `Activityparties`, `Businessunits`, `Systemusers`, `Teams`, `Cr603_chklst_departmentses`, …) | Dataverse Web API, same environment, user's session |
| Microsoft Dataverse connector (`MicrosoftDataverseService`, including all `…WithOrganization` operations) | Dataverse Web API, same environment; the `organization` parameter is ignored |
| File columns and notes (`uploadFileToRecord`, `downloadFileFromRecord`, `annotations`, file-block actions) | Web API file endpoints / unbound actions, same environment |
| `@microsoft/power-apps/app` `getContext()` (`src/main.tsx`, Pulse sidebar user) | `WhoAmI` + `systemusers` lookup (fullName, objectId, UPN). `queryParams` are read from the URL and from `?data=` |

No Office 365 Users or other non-Dataverse connectors are used (the only connection reference is Microsoft Dataverse).

## Could not transfer
| What | Where in the code | What happens now | Suggested fix |
|---|---|---|---|
| Pulse sidebar data: modules, apps, permissions, favourites, usage tracking (`pulse_modules`, `pulse_apps`, `pulse_apppermissions`, `pulse_favorites`, `pulse_appusagestatses`, `pulse_appuserlastuseds`) | `node_modules/pulse-shared-navigation/dist/data/dataverseClient.js` (`PULSE_ORGANIZATION_URL = https://org319b4ea9.crm4.dynamics.com`, DT New), used by `src/pulseNav.tsx` | A web resource can only call its own org's Web API, so these reads go to the hosting environment (Live). If the `pulse_*` tables don't exist in Live, the sidebar shows its error state or "No apps available". The rest of the app is unaffected. | Either (a) install the Pulse solution's tables in Live and keep the data in sync, or (b) expose the Pulse data from DT New through a Power Automate flow with an HTTP trigger or a custom API in Live, and pass a matching `client` to `PulseNavigation`. |

## Behaviour differences to check
- **Security roles in Live.** The Code App acted through a Dataverse connection. The web resource acts as the signed-in user, so every user needs read/write roles in Live on: `erc_communications`, `erc_externalparties`, `erc_sla2s`, `erc_licenseandcontracts`, `erc_renewals`, `erc_notifications`, `erc_documentarchives`, `erc_communicationaudits`, `erc_esclationchains`, `emails`, `activityparties`, `activitymimeattachments`, `annotations`, `businessunits`, `cr603_chklst_departmentses`, `systemusers`, `teams`, `roles`.
- **Navigation inside an iframe.** In a model-driven app, the web resource runs in an iframe. The Pulse sidebar uses `window.location.href = …` to launch another app and to go "Home" (`usePulseNavigation.js:52`, `PulseNavigation.js:34`). That navigates the iframe, not the whole page, so the launched app opens inside the frame. The Pulse hub link (`PULSE_HUB_URL`) points to a Power Apps player URL in DT New. If you open the web resource directly (`/WebResources/erc_controltower`), this doesn't apply.
- **Deep links.** In the web resource, `communicationDeepLink()` builds `https://<host>/WebResources/<name>?comm=<guid>` instead of a Power Apps player link. Inside a model-driven app, the GUID can also arrive as `?data=<guid>`; the app already reads both.
- **Current user name.** The app header and some defaults use a hard-coded `ME = "Mariam Alaa"` (`src/data/store.ts:2754`). This is the same in the Code App and is not caused by the conversion. The Pulse sidebar shows the real signed-in user.
- **Startup timeouts.** `src/main.tsx` waits up to 8 s for `getContext()`. In the web resource this is a single fast `WhoAmI` call, so startup is quicker.
- **Which environment the Code App's table services read.** In the Code App, the generated table services use the app's default Dataverse data source (`default.cds`), while files go to Live by URL. In the web resource, everything uses the hosting environment. Make sure the `erc_*` data your users rely on is in Live.

## Old web-resource setup (replaced)
The project already had a hand-built web-resource build. It was replaced by this folder:
- Removed: `vite.webresource.config.ts`, `webresource-build/index.html`, `webresource-build/main.tsx`, `webresource-dist/`, `AndalusiaPulse-WebResource.html`. All were in git and can be restored from history.
- **Kept:** `webresource-build/power-apps-data.ts`. `src/data/remoteDataverse.ts` imports it, and the normal Code App build (`tsc -b`) type-checks all of `src/`. Deleting it would break `npm run build`. It isn't used by the new web resource build.
- If you uploaded `AndalusiaPulse-WebResource.html` before, upload `Webresource/index.html` into the same web resource instead.

## Files written
Everything is in one folder, `Webresource/`:
- `Webresource/index.html`: the web resource. Upload this one file.
- `Webresource/MIGRATION-REPORT.md`: this report.
- `Webresource/kit/`: build kit (shims + Vite config). Rebuild at any time with `npm run build:webresource`.

Outside the folder, only `package.json` and `package-lock.json` changed: the `build:webresource` script now points to `Webresource/kit/vite.webresource.config.ts`, and `vite-plugin-singlefile` (^2.3.4) was added as a dev dependency. npm also reconciled a few lockfile entries, including a patch bump of `picomatch`.

## Checks run
- Build: ok. One output file, `Webresource/index.html`, 577 KB (gzip ≈160 KB), well under the 5 MB limit.
- Code App type-check (`tsc -b`) after the changes: ok.
- Smoke test (headless Edge, mocked Dataverse, with and without sample rows): it rendered the Executive Dashboard with the sample data, with 0 console errors, 0 uncaught errors, 0 calls to other orgs and 0 external calls. Every request went to `/api/data/v9.2/` on the hosting org.
