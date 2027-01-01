import { cpSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDossier } from './vendor/makefun-game.ts';

const root = import.meta.dirname;
const outputDir = resolve(root, process.env.MAKEFUN_OUTPUT_DIR || '/output');
const gameDir = join(root, 'game');
const screenshotsDir = join(root, 'screenshots');

mkdirSync(outputDir, { recursive: true });
cpSync(gameDir, join(outputDir, 'game'), { recursive: true, force: true });
cpSync(screenshotsDir, join(outputDir, 'screenshots'), { recursive: true, force: true });

// The local API reads both directories under root and returns UTF-8 JSON.
const bytes = await buildDossier(root, {
  text_max_bytes: Number.MAX_SAFE_INTEGER,
  screenshots: { max: Number.MAX_SAFE_INTEGER, max_bytes: Number.MAX_SAFE_INTEGER },
});
const dossier = JSON.parse(new TextDecoder().decode(bytes));
const dossierPath = join(outputDir, 'dossier.json');
writeFileSync(dossierPath, JSON.stringify(dossier, null, 2), 'utf8');

console.log(`Export complete: ${outputDir} (dossier.json: ${statSync(dossierPath).size} bytes)`);
