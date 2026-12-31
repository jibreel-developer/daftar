import { $ } from "bun";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Electrobun changes the bundle right before making its own .dmg, so that one is never validly signed.
const { ELECTROBUN_OS, ELECTROBUN_BUILD_ENV, ELECTROBUN_BUILD_DIR, ELECTROBUN_ARTIFACT_DIR } = process.env;

if (ELECTROBUN_OS === "macos" && ELECTROBUN_BUILD_ENV === "stable") {
  const app = join(ELECTROBUN_BUILD_DIR!, "Daftar.app");
  // Ad-hoc signature. No --deep: it would replace the bundled Bun's own signature and entitlements.
  await $`codesign --force --sign - ${app}`;

  const folder = mkdtempSync(join(tmpdir(), "daftar-dmg-"));
  try {
    await $`ditto ${app} ${join(folder, "Daftar.app")}`;
    await $`ln -s /Applications ${folder}`;
    await $`hdiutil create -ov -volname Daftar -srcfolder ${folder} -format ULFO ${join(ELECTROBUN_ARTIFACT_DIR!, "macos-arm64-Daftar.dmg")}`;
  } finally {
    await $`rm -rf ${folder}`;
  }
}
