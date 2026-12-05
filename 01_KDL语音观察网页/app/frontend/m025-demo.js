import { createHomePage } from './home-page.js';
import { element } from './components.js';
import { teamCopy } from './m025-copy.js';
const root = document.createElement('div'); root.className = 'preview-frame m011-preview m021-preview'; document.querySelector('#app').append(root);
const status = element('p', { text: teamCopy.notice });
const page = createHomePage({ onStart: () => {}, versionText: teamCopy.version, informationText: teamCopy.information });
const stage = element('div', { className: 'preview-stage' }); const viewport = element('div', { className: 'page-viewport' }); viewport.append(page.element); stage.append(viewport); root.append(status, stage);
page.setRuntimeState({ phase: 'empty', fields: { observer: '', target: '' }, busy: false });
for (const [label, text] of [['已连接', teamCopy.notice], ['连接中', teamCopy.connecting], ['失效或到期', teamCopy.denied]]) {
  const button = element('button', { text: label, type: 'button' });
  button.onclick = () => { status.textContent = text; };
  root.prepend(button);
}
