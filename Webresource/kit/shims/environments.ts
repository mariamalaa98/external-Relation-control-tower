/**
 * Same-environment replacement for src/data/environments.ts (web resource build only).
 *
 * In the Code App, every read and write targets DATA_ENVIRONMENT (Live,
 * https://org2f45e702.crm4.dynamics.com) through the cross-environment
 * Dataverse connector. Inside a web resource the page is served by the
 * Dataverse org itself, so the data environment is simply the hosting org.
 *
 * Exports exactly the same names as the original module.
 */
const HOST = window.location.origin;

/** Not used by the web resource (there is no `power-apps push`); kept so imports resolve. */
export const PUSH_ENVIRONMENT = {
  id: "cd78a59b-e16f-e4aa-b0a1-8e450a70ed56",
  url: HOST,
  name: "Hosting environment",
} as const;

/** Dataverse org every read and write targets: the org hosting this web resource. */
export const DATA_ENVIRONMENT = {
  id: "",
  url: HOST,
  name: "Hosting environment",
} as const;
