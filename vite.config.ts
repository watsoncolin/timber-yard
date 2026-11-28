import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';

// Build id stamped into playtest recordings so results can be tied to a version.
function buildId() {
  const sha = process.env.GITHUB_SHA?.slice(0, 7) ?? (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'local'; } })();
  return `${sha}-${new Date().toISOString().slice(0, 10)}`;
}

// Relative base so the build works at https://<user>.github.io/timber-yard/ and locally.
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(buildId()) },
});
