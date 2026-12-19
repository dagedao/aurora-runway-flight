// Aurora Runway — hand-in program for make.fun (program/v1).
//
// The grader runs this once (twice, byte-identical) in a sandbox with the
// repository read-only and a writable /output. It copies the static game
// and its screenshots into the output directory, writes the dossier the
// judge reads with the kit's buildDossier, then exits. No server, no
// network, no clock, no randomness — the same repository always hands in
// exactly the same bytes. Outside the grader, MAKEFUN_OUTPUT_DIR stands in
// for /output so the maker can preview the hand-in locally.

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";

const GAME_CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function copyTree(name: string): void {
  const from = join(repoRoot, name);
  const to = join(outputDir, name);
  if (!existsSync(from)) throw new Error(`missing ${name}/ in repository`);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

mkdirSync(outputDir, { recursive: true });
copyTree("game");
copyTree("screenshots");

// Fail loudly rather than hand in an unplayable bundle: the entry point and
// at least the cover screenshot must be present in what we just copied.
if (!existsSync(join(outputDir, "game", "index.html"))) {
  throw new Error("game/index.html missing from output");
}
if (!existsSync(join(outputDir, "screenshots"))) {
  throw new Error("screenshots/ missing from output");
}
const shots = readdirSync(join(outputDir, "screenshots")).filter((name) =>
  /\.(?:jpe?g|png)$/i.test(name),
);
if (shots.length < 3 || shots.length > 4) {
  throw new Error(`expected 3 or 4 screenshots, found ${shots.length}`);
}

const dossier = buildDossier(outputDir, GAME_CAPS);
writeFileSync(join(outputDir, "dossier.json"), dossier);

console.log(
  `aurora-runway: game/ + screenshots/ -> ${outputDir}, dossier.json ${dossier.length} bytes`,
);
