import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";

const from = new URL("../src/storage/migrations/", import.meta.url);
const to = new URL("../dist/storage/migrations/", import.meta.url);
mkdirSync(to, { recursive: true });
for (const f of readdirSync(from)) if (f.endsWith(".sql")) cpSync(new URL(f, from), new URL(f, to));

const dashboard = new URL("../dashboard/out/", import.meta.url);
const dashboardTo = new URL("../dist/dashboard/", import.meta.url);
rmSync(dashboardTo, { recursive: true, force: true });
if (existsSync(new URL("index.html", dashboard))) cpSync(dashboard, dashboardTo, { recursive: true });
else console.warn("dashboard/out not found: the build has no dashboard (run npm run build:dashboard first)");

// npm link sets this bit once; a later build writes the file again without it.
chmodSync(new URL("../dist/cli/index.js", import.meta.url), 0o755);
