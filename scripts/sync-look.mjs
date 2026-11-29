// Copies app/design/look.css (the one place the look is set) into the two CSS module files, between the LOOK:START and
// LOOK:END markers, so the dashboard and the Command Center always share the same rules. Runs before every build
// (package.json "prebuild"). If a file has no markers yet, the block is added at the end.
import fs from 'fs';
import path from 'path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const look = fs.readFileSync(path.join(root, 'app/design/look.css'), 'utf8').trim();
const START = '/* LOOK:START (generated from app/design/look.css by scripts/sync-look.mjs; do not edit here) */';
const END = '/* LOOK:END */';
const block = `${START}\n${look}\n${END}\n`;

for (const rel of ['app/design/ui.module.css', 'app/command/command.module.css']) {
  const file = path.join(root, rel);
  const s = fs.readFileSync(file, 'utf8');
  const a = s.indexOf('/* LOOK:START'), b = s.indexOf(END);
  const next = a >= 0 && b > a ? s.slice(0, a) + block + s.slice(b + END.length).replace(/^\r?\n/, '') : `${s.trimEnd()}\n\n${block}`;
  if (next !== s) { fs.writeFileSync(file, next); console.log(`look: updated ${rel}`); }
}
