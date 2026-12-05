import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
export const libraryRoot = fileURLToPath(new URL('../', import.meta.url));
export const repoRoot = resolve(libraryRoot, '../..');
export const sourceRelative = '01_KDL语音观察网页/app/dist-m025-team';
export const sourceRoot = resolve(repoRoot, sourceRelative);
export const origin = 'https://kdl-observe.cn';
// Preserve deployed CSS order, including historical overrides. Do not flatten tokens by hand.
export const styles = ['tokens.css', 'styles.css', 'observation.css', 'export.css', 'interaction.css', 'm011.css', 'fixed-layout.css', 'm012.css', 'm014.css', 'm015.css', 'm019.css', 'm021.css'];
export const categories = {
  '静态UI': [...styles, 'm016.css', 'm017.css', 'm018.css', 'brand-asset.js', 'assets/kdl-logo-hd.png', 'components.js', 'home-page.js', 'm021-workspace.js', 'm021-dialog.js', 'compact-dialog.js'],
  '动态效果': ['home-intro.js', 'motion-tokens.js', 'interaction-tokens.js', 'interaction-motion.js', 'interaction.css', 'letter-flight.js', 'history-popover-motion.js', 'm021-recorder.js', 'm021-paint.js', 'm021-paint-card.js', 'm021-pigment-mesh.js', 'm021-capture-rules.js', 'm021-record-exit.js', 'm021-edit-reveal.js'],
};
// interaction.css is physically owned by the static style stack, and indexed by both categories.
export const entries = Object.entries(categories).flatMap(([category, names]) => names.map(name => ({ name, category, path: `${category}/智能观察/${name}` }))).filter((entry, index, all) => all.findIndex(other => other.name === entry.name) === index);
export const sourceMap = new Map(entries.map(entry => [entry.name, entry.path]));
