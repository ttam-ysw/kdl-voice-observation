import { reviewWorkbook } from '../fusion/review-export.mjs';
import { element } from './components.js';
import { action } from './m021-dialog.js';
import { createFusionDialog } from './fusion-motion.js';
import { createM021Workspace } from './m021-workspace.js';

export function openFusionClassSettings({controller, trigger, host, onClose, appendExtras, onReturn=()=>{}, createReviewWorkbook=reviewWorkbook}) {
    const state = controller.snapshot();
    createFusionDialog({ shell: host, trigger, title: '课堂与导出', onClose, build(d) {
      const body = element('div', { className: 'fusion-dialog-body fusion-settings-actions' }), status = element('p', { role: 'status', className: 'fusion-caption' });
      body.append(action('同步并刷新', 'fusion-refresh', b => run(b, async () => { await controller.refresh(); status.textContent = '已核对同步状态。'; })), status);
      body.append(action('导出复核表格','fusion-review-export',b=>run(b,async()=>{
        await controller.refresh();
        const current=controller.snapshot();
        const bytes=createReviewWorkbook(current),blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
        const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='KDL-观察复核与拆分.xlsx';
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
        status.textContent='已导出观察分析与拆分对应附表；原始账本和原音仍单独保留。';
      })));
      if (state.ended) body.append(action('导出本机账本与原音', 'fusion-exports', () => d.close(() => {
        const previous = [...host.children];
        const restore = () => { page.destroy(); frame.remove(); previous.forEach(n => n.hidden = false); onReturn(); };
        const page = createM021Workspace({ controller: controller.exportController, paint: true, onNewClass: restore });
        const back = action('返回工作台', 'export-back-workbench', restore);
        const frame = element('section', { className: 'fusion-export-screen' }); frame.append(back, page.element);
        previous.forEach(n => n.hidden = true); host.append(frame);
      }), true));
      async function run(button, task) { button.disabled = true; try { await task(); } catch (e) { status.textContent = e.message || '操作未完成，请重试。'; } finally { button.disabled = false; d.layout(); } }
      appendExtras?.(body,d);d.append(body);
    } });
  }
