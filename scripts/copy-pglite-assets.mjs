// Copies the PGlite runtime files into the server build output.
// Done with Node instead of "cp" so the build also works on Windows (cmd),
// where "cp" is not available.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = join(root, "node_modules", "@electric-sql", "pglite", "dist");
const targetDir = join(root, ".output", "server", "_libs");
const files = ["pglite.data", "pglite.wasm", "initdb.wasm"];

if (!existsSync(targetDir)) {
  mkdirSync(targetDir, { recursive: true });
}

for (const file of files) {
  copyFileSync(join(sourceDir, file), join(targetDir, file));
}

console.log(`Copied ${files.join(", ")} to .output/server/_libs/`);
