// Stages the built Nitro server (.output/) and SQL migrations (drizzle/migrations/)
// into electron/staged-server/ for electron-builder extraResources.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const electronDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(electronDir, "..");
const stageRoot = path.join(electronDir, "staged-server");

const outputDir = path.join(repoRoot, ".output");
const serverEntry = path.join(outputDir, "server", "index.mjs");
const migrationsDir = path.join(repoRoot, "drizzle", "migrations");

if (!fs.existsSync(serverEntry)) {
  console.error(`Missing built server at ${serverEntry}. Run "npm run build" in the repo root first.`);
  process.exit(1);
}
if (!fs.existsSync(migrationsDir)) {
  console.error(`Missing migrations directory at ${migrationsDir}.`);
  process.exit(1);
}

// Sync electron/package.json version with root package.json so installers always match.
const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const electronPkgPath = path.join(electronDir, "package.json");
const electronPkg = JSON.parse(fs.readFileSync(electronPkgPath, "utf8"));
if (electronPkg.version !== rootPkg.version) {
  electronPkg.version = rootPkg.version;
  fs.writeFileSync(electronPkgPath, JSON.stringify(electronPkg, null, 2) + "\n");
}

fs.rmSync(stageRoot, { recursive: true, force: true });
fs.mkdirSync(path.join(stageRoot, "drizzle"), { recursive: true });

fs.cpSync(outputDir, path.join(stageRoot, ".output"), { recursive: true });
fs.cpSync(migrationsDir, path.join(stageRoot, "drizzle", "migrations"), { recursive: true });

console.log(`Staged AgentRoom v${rootPkg.version} server into ${stageRoot}`);
