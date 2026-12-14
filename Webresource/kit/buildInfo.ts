/** Version data stamped into the bundle at build time (shown at the bottom of the side menu). */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function buildInfoDefines(root: string, target: string): Record<string, string> {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: string };
  let commit = '';
  try { commit = execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a git checkout */ }
  return {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '0.0.0'),
    __APP_COMMIT__: JSON.stringify(commit),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __APP_TARGET__: JSON.stringify(target),
  };
}
