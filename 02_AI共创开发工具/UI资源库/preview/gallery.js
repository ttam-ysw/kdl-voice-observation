const groups = {
  static: [
    ['m027-mobile','手机卡牌 UI v1 · 当前基准','M027 / 手机工作台 / 候选管理','最新用户指定基准。创建和切课局部更新，十位候选分两组翻牌，原录音及留白回看浮层。','M027-手机卡牌-v1 / index.html · prototype.css · prototype.js'],
    ['foundation','品牌与基础样式','Logo / 配色 / 字体 / 控件','原版高清 Logo、M021 作用域配色、胶囊输入框、按钮与图标。','tokens.css · m021.css · components.js · brand-asset.js'],
    ['home','准备课堂页面','首页布局 / 表单','直接使用原版首页组件，停用展示动画，供查看结构和控件状态。','home-page.js · styles.css · m011.css'],
    ['cards','观察记录与状态','记录卡 / 状态 / 操作按钮','按原版记录卡结构组合虚构内容；展示正常、待处理、修改标记。','m021-workspace.js（结构参考）· observation.css · m021.css'],
  ],
  motion: [
    ['m027-mobile','手机卡牌转场 · 当前基准','发牌 / 翻面 / 回看 / GO','右侧竖直发牌、逐张180度翻面；回看同步展开并提速15%，按住说话沿用原颜料链。','M027-手机卡牌-v1 / prototype.js · 原版录音模块'],
    ['m027-slider','渐变滑块与刻度轻跳','拖动渐变 / 按住放大 / 刻度跳动','红蓝绿连续渐变，松手吸附，逐刻度阻尼小跳与防抖，遵从减少动态效果。','M027-手机卡牌-v1 / slider-preview.js · slider-preview.css'],
    ['intro','品牌入场与 GO 激活','入场 / 回弹 / 飞溅','自动播放原版品牌入场；填写两项后可体验 GO 激活反馈。','home-intro.js · motion-tokens.js · interaction-motion.js'],
    ['transition','首页到观察页','KDL 字母飞行 / 页面转场','填写两项，点击 GO，播放原版字母飞行及页面进入；重置可重播。','interaction-motion.js · letter-flight.js · interaction-tokens.js'],
    ['paint','颜料喷射 → 融合成卡','按住 / 喷射 / 成卡 / 显字','按住模拟按钮超过 0.8 秒再松开，体验原版颜料链；短按取消。不使用麦克风。','m021-recorder.js · m021-paint.js · m021-paint-card.js · m021-pigment-mesh.js'],
    ['dialog','弹窗展开与收起','按钮变形 / 关闭 / 焦点恢复','点击示例按钮，体验原版弹窗动画；可按 Escape 关闭。','m021-dialog.js · history-popover-motion.js · compact-dialog.js'],
    ['exit','卡片更新与退出','显字 / 收拢 / 位移','两个演示按钮分别运行原版卡片更新和退出动画，不删除任何真实记录。','m021-edit-reveal.js · m021-record-exit.js'],
  ],
};
let active = 'static', selected = 'foundation';
const frame = document.querySelector('#sample');
const sceneUrl=id=>id==='m027-mobile'?'/m027-mobile-v1/':id==='m027-slider'?'/m027-mobile-v1/slider-preview.html':`/sample.html?scene=${id}`;
function select(item) {
  const [id,title,,description,source] = item; selected = id;
  document.querySelector('#sample-title').textContent = title;
  document.querySelector('#sample-description').textContent = description;
  document.querySelector('#source-files').textContent = source;
  document.querySelector('#sample-boundary').textContent = id.startsWith('m027-')?'用户指定的手机UI基准，已冻结当前源码和依赖。仅虚构内存预览；真实业务需单独接入。':active === 'motion' ? '直接调用原版动画函数；时序调度和虚构数据由资源库适配层提供。遵从系统“减少动态效果”设置。' : '静态分类用于观察外观，原文件中与动效共用的 CSS 未裁剪，避免改变基底。';
  for (const button of document.querySelectorAll('#resource-list button')) button.setAttribute('aria-current', String(button.dataset.scene === id));
  frame.src = sceneUrl(id);
}
function show(group) {
  active = group;
  document.querySelector('#static-tab').setAttribute('aria-pressed', String(group === 'static'));
  document.querySelector('#motion-tab').setAttribute('aria-pressed', String(group === 'motion'));
  document.querySelector('#category-note').textContent = group === 'static' ? '静态 UI · 可复用外观与页面结构。' : '动态效果 · 原版函数与独立播放示例。';
  const list = document.querySelector('#resource-list'); list.replaceChildren();
  for (const item of groups[group]) {
    const button = document.createElement('button'); button.dataset.scene = item[0];
    const label = document.createElement('span'); label.textContent = item[1];
    const meta = document.createElement('small'); meta.textContent = item[2];
    button.append(label,meta); button.addEventListener('click',()=>select(item)); list.append(button);
  }
  select(groups[group][0]);
}
document.querySelector('#static-tab').addEventListener('click',()=>show('static'));
document.querySelector('#motion-tab').addEventListener('click',()=>show('motion'));
document.querySelector('#replay').addEventListener('click',()=>{frame.src=sceneUrl(selected);});
show('static');
