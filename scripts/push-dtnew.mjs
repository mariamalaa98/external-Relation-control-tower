/**
 * Publishes the Code App to DT New without changing the Code App Development
 * app id stored in power.config.json.
 *
 * DT New: https://org319b4ea9.crm4.dynamics.com
 * Environment id: 9ce6fb09-5b63-e9f4-9185-b707b4b3425e
 *
 * The first run creates the app in DT New. Later runs update that same app
 * (its id is saved in power.dtnew.config.json).
 *
 * Optional settings (set them in the terminal before `npm run push:dtnew`):
 *   $env:DTNEW_CONNECTION_ID = "<Microsoft Dataverse connection id in DT New>"
 *   $env:DTNEW_SOLUTION_ID   = "<solution id in DT New>"
 * Without DTNEW_SOLUTION_ID the app goes to the default solution.
 *
 * Data is not affected by this script: the app reads and writes the
 * environment set in src/data/environments.ts (DATA_ENVIRONMENT).
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DTNEW_ENVIRONMENT_ID = "9ce6fb09-5b63-e9f4-9185-b707b4b3425e";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const configPath = join(root, "power.config.json");
const dtPath = join(root, "power.dtnew.config.json");

const original = readFileSync(configPath, "utf8");
const config = JSON.parse(original);
const saved = existsSync(dtPath) ? JSON.parse(readFileSync(dtPath, "utf8")) : {};

const solutionId = process.env.DTNEW_SOLUTION_ID || saved.solutionId || "";
const connectionId = process.env.DTNEW_CONNECTION_ID || saved.connectionId || "";

if (!connectionId && !saved.connectionReferences) {
  console.error(
    "Set the Microsoft Dataverse connection id of DT New first, for example:\n" +
    '  $env:DTNEW_CONNECTION_ID = "<connection id>"; npm run push:dtnew\n' +
    "Find it in https://make.powerapps.com > DT New > Connections > Microsoft Dataverse (the id is in the page URL).",
  );
  process.exit(1);
}

const connectionReferences = connectionId
  ? {
    [connectionId]: {
      id: "/providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps",
      displayName: "Microsoft Dataverse",
      dataSources: ["commondataserviceforapps"],
      authenticationType: "Oauth",
      dataSets: {},
    },
  }
  : saved.connectionReferences;

const next = {
  ...config,
  environmentId: DTNEW_ENVIRONMENT_ID,
  appId: saved.appId || null,
  connectionReferences,
};

writeFileSync(configPath, JSON.stringify(next, null, 2) + "\n");
let code = 1;
try {
  const args = ["push", ...(solutionId ? ["-s", solutionId] : [])];
  console.log(`Pushing to DT New (${DTNEW_ENVIRONMENT_ID})${solutionId ? ` in solution ${solutionId}` : ""}…`);
  const result = spawnSync("power-apps", args, {
    cwd: root,
    stdio: "inherit",
    shell: true,
  });
  code = result.status ?? 1;
  if (code === 0) {
    const pushed = JSON.parse(readFileSync(configPath, "utf8"));
    writeFileSync(dtPath, JSON.stringify({
      ...next,
      appId: pushed.appId,
      connectionReferences: pushed.connectionReferences || connectionReferences,
      connectionId,
      solutionId,
    }, null, 2) + "\n");
    console.log(`DT New app id: ${pushed.appId}`);
  }
} finally {
  writeFileSync(configPath, original);
}
process.exit(code);
