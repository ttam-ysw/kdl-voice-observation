import { readFile, writeFile, copyFile } from 'node:fs/promises';
const prepare = async (from, to, transform = value => value) => {
  const text = await readFile(new URL(from, import.meta.url), 'utf8');
  await writeFile(new URL(to, import.meta.url), transform(text.replaceAll('evidence/m011-r3', 'evidence/m011-r5').replaceAll('M011-session-and-cards-demo-3', 'M011-session-and-cards-demo-5').replaceAll('4181', '4182')));
};
await prepare('./verify-m011-r3-browser.mjs', './verify-m011-r5-browser.mjs');
await prepare('./verify-m011-r3-details.mjs', './verify-m011-r5-details.mjs', text => text.replace("check('new record rendering preserves the list position', Math.abs(await by(motion, 'observation-records').evaluate(node => node.scrollTop) - listBefore) < 1 && rectsEqual(fixedBefore, await fixedRects(motion)));", "check('new recording reveals the latest record at the bottom', await by(motion, 'observation-records').evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) < 2) && rectsEqual(fixedBefore, await fixedRects(motion)));").replace("'m011-r3-return-and-fixed-scroll", "'m011-r5-return-and-fixed-scroll"));
await prepare('./verify-m011-r3-project.mjs', './verify-m011-r5-project.mjs', text => text.replace("'interaction-motion.js', ", '').replace("const previousRoot = resolve(appRoot, 'revisions/m011-r1/dist');", "const previousRoot = resolve(appRoot, 'revisions/m011-r3/dist');").replace('83ce2d3cb1d0aef3c8778fe93b3177fb6e9fd6684007bbf1263d5355e467c9cd', '29798c63868d4762aeffa8b213a0c5740d11c8a09f219c704912ff48738d6541').replace('reused motion, visual tokens and export styles unchanged', 'reused intro, motion tokens and export styles unchanged'));
await prepare('./serve-m011-r3-phone.mjs', './serve-m011-r5-phone.mjs');
await prepare('./verify-m011-r3-live.mjs', './verify-m011-r5-live.mjs');
await prepare('./verify-m011-r3-playback.mjs', './verify-m011-r5-playback.mjs', text => text.replace('m011-r3-return-and-fixed-scroll', 'm011-r5-return-and-fixed-scroll'));
await copyFile('D:/xwechat_files/wxid_kxoaoifa080x22_896a/msg/video/2026-09/0dfdb4812bb8e5d80938c0702476c9e1.mp4', new URL('../../design/M011/source/R002-窄屏字母转场反馈.mp4', import.meta.url));
