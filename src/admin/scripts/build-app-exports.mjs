/**
 * Rebuilds the web copies of the three apps that this console serves at
 * /app, /merchant and /partner. They are plain files in public/, so they stay
 * as old as the last run of this script: run it whenever an app changes.
 *
 *     node scripts/build-app-exports.mjs            all three
 *     node scripts/build-app-exports.mjs vendor     just one
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const API = process.env.EXPO_PUBLIC_API_URL || "https://api.reditoe.com/api";
const APPS = { user: "app", vendor: "merchant", delivery: "partner" };

/**
 * Expo puts icon fonts under assets/node_modules/…/build/, and git ignores both
 * names, so they never reached the server and every icon was blank.
 */
const FONTS = "node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts";

function keepFonts(out) {
  renameSync(join(out, "assets", FONTS), join(out, "assets", "icon-fonts"));
  renameSync(join(out, "assets", "node_modules"), join(out, "assets", "modules"));
  for (const entry of readdirSync(out, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || ![".js", ".html", ".css"].includes(extname(entry.name))) continue;
    const file = join(entry.parentPath, entry.name);
    const text = readFileSync(file, "utf8");
    const moved = text
      .replaceAll(`/assets/${FONTS}/`, "/assets/icon-fonts/")
      .replaceAll("/assets/node_modules/", "/assets/modules/");
    if (moved !== text) writeFileSync(file, moved);
  }
}

const asked = process.argv.slice(2);
for (const [app, base] of Object.entries(APPS)) {
  if (asked.length && !asked.includes(app)) continue;
  const out = mkdtempSync(join(tmpdir(), `reditoe-${app}-`));
  const { status } = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], {
    cwd: join(SRC, app),
    env: { ...process.env, CI: "1", EXPO_PUBLIC_API_URL: API },
    stdio: "inherit",
    shell: true,
  });
  if (status !== 0) process.exit(status ?? 1);
  keepFonts(out);
  const target = join(SRC, "admin", "public", base);
  rmSync(target, { recursive: true, force: true });
  cpSync(out, target, { recursive: true });
  rmSync(out, { recursive: true, force: true });
  console.log(`${app} → admin/public/${base}`);
}
