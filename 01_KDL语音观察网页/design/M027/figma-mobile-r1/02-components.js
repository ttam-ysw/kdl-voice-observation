const F={"createdNodeIds":["VariableCollectionId:5:2","VariableCollectionId:5:3","VariableID:5:4","VariableID:5:5","VariableID:5:6","VariableID:5:7","VariableID:5:8","VariableID:5:9","VariableID:5:10","VariableID:5:11","VariableID:5:12","VariableID:5:13","VariableID:5:14","VariableID:5:15","VariableID:5:16","VariableID:5:17","VariableID:5:18","VariableID:5:19","VariableID:5:20","VariableID:5:21","VariableID:5:22","VariableID:5:23","VariableID:5:24","VariableID:5:25","VariableID:5:26","VariableID:5:27","VariableID:5:28","VariableID:5:29","VariableID:5:30","VariableID:5:31","VariableID:5:32","VariableID:5:33","VariableID:5:34","VariableID:5:35","VariableID:5:36","VariableID:5:37","VariableID:5:38","VariableID:5:39","VariableID:5:40","VariableID:5:41","VariableID:5:42","VariableID:5:43","VariableID:5:44","VariableID:5:45","VariableID:5:46","VariableID:5:47","VariableID:5:48","S:0f3395a518277077b38fbb270fdd82374d1c14e8,","S:20f6bac48737b2e7584b6302feec738b8cbb663d,","S:ef18c3e444abcf79d16b97fb645f28e10d721d26,","S:5b9fa3c485638580e71526f1f5ee0c3bd232b652,","S:d81f3b39b525281c242c897df15401fc7fa95526,","S:07aafac6408f3cf600d80e57ce59cd740686c437,","S:febccb45848be1aa3b81ebb2663dfb214a387d33,","S:e0493a13f72022ed2657181f1622fbaeb8b3b07b,","5:57","5:58"],"mutatedNodeIds":["0:1","3:2"],"pages":{"main":"0:1","foundation":"5:57","motion":"5:58"},"variables":{"canvas":"VariableID:5:5","surface":"VariableID:5:7","muted":"VariableID:5:9","ink":"VariableID:5:11","secondary":"VariableID:5:13","border":"VariableID:5:15","blue":"VariableID:5:17","green":"VariableID:5:19","red":"VariableID:5:21","blueSoft":"VariableID:5:23","greenSoft":"VariableID:5:25","redSoft":"VariableID:5:27","go":"VariableID:5:29","goLight":"VariableID:5:31","goDeep":"VariableID:5:33","goRing":"VariableID:5:35","yellow":"VariableID:5:37","yellowSoft":"VariableID:5:39","gap4":"VariableID:5:40","gap8":"VariableID:5:41","gap12":"VariableID:5:42","gap16":"VariableID:5:43","gap24":"VariableID:5:44","gap32":"VariableID:5:45","radius16":"VariableID:5:46","radius24":"VariableID:5:47","pill":"VariableID:5:48"},"textStyles":{"caption":"S:0f3395a518277077b38fbb270fdd82374d1c14e8,","label":"S:20f6bac48737b2e7584b6302feec738b8cbb663d,","body":"S:ef18c3e444abcf79d16b97fb645f28e10d721d26,","button":"S:5b9fa3c485638580e71526f1f5ee0c3bd232b652,","section":"S:d81f3b39b525281c242c897df15401fc7fa95526,","title":"S:07aafac6408f3cf600d80e57ce59cd740686c437,","number":"S:febccb45848be1aa3b81ebb2663dfb214a387d33,"},"shadowStyle":"S:e0493a13f72022ed2657181f1622fbaeb8b3b07b,","collections":[{"id":"VariableCollectionId:5:2","count":18},{"id":"VariableCollectionId:5:3","count":27}],"font":"Noto Sans SC","logoHash":"be648a4614c3f955747a68bd3a8852933f3382c3"};
const page=await figma.getNodeByIdAsync(F.pages.foundation);
await figma.setCurrentPageAsync(page);
await Promise.all(['Regular','Medium','Bold'].map(style=>figma.loadFontAsync({family:'Noto Sans SC',style})));
const created=[],mutated=[page.id];
const track=n=>(created.push(n.id),n);
const vars={};for(const [k,id] of Object.entries(F.variables))vars[k]=await figma.variables.getVariableByIdAsync(id);
const paint=k=>figma.variables.setBoundVariableForPaint({type:'SOLID',color:{r:1,g:1,b:1}},'color',vars[k]);
const fill=(n,k)=>{n.fills=[paint(k)];};
async function txt(parent,text,style='body',color='ink',name='Label'){const t=track(figma.createText());parent.appendChild(t);await t.setTextStyleIdAsync(F.textStyles[style]);t.characters=text;t.name=name;fill(t,color);return t;}
function al(parent,name,dir,w,h,gap=8,bg=null){const n=track(figma.createAutoLayout(dir));parent.appendChild(n);n.name=name;n.resize(w,h);n.layoutSizingHorizontal='FIXED';n.layoutSizingVertical='FIXED';n.itemSpacing=gap;n.fills=bg?[paint(bg)]:[];return n;}
function comp(name,w,h,bg,dir='HORIZONTAL'){const c=track(figma.createComponent());page.appendChild(c);c.name=name;c.resize(w,h);c.layoutMode=dir;c.primaryAxisSizingMode='FIXED';c.counterAxisSizingMode='FIXED';c.primaryAxisAlignItems='CENTER';c.counterAxisAlignItems='CENTER';c.itemSpacing=8;fill(c,bg);c.cornerRadius=16;c.setBoundVariable('cornerRadius',vars.radius16);return c;}
function property(c,t,name,value){const key=c.addComponentProperty(name,'TEXT',value);t.componentPropertyReferences={characters:key};return key;}
function variants(name,list,x,y,w,h,cols=3){const s=track(figma.combineAsVariants(list,page));s.name=name;s.description='KDL 手机界面 r1。使用项目原生色彩变量；点击热区至少 48px。';s.x=x;s.y=y;s.fills=[];s.resize(cols*(w+24)+48,Math.ceil(list.length/cols)*(h+24)+48);list.forEach((n,i)=>{n.x=24+(i%cols)*(w+24);n.y=24+Math.floor(i/cols)*(h+24)});return s;}
const cover=al(page,'00 设计说明与基础', 'VERTICAL',1032,830,24,'canvas');cover.x=64;cover.y=190;cover.paddingLeft=32;cover.paddingRight=32;cover.paddingTop=32;cover.paddingBottom=32;
await txt(cover,'KDL · 手机工作台','title');
await txt(cover,'卡牌选人 → 进入观察 → 按对象复核','section');
await txt(cover,'手绘草稿 r1  /  390 × 844  /  原生可编辑','label','secondary');
const principles=await txt(cover,'01   所有课堂入口集中在标题下方，随时切换。\n02   扇形卡牌保留抽牌的触感；GO 沿用原红色按钮。\n03   每项指标独立选择对象、方向与无法评价状态。\n04   工作台主体自上向下进入，课堂卡片最后由右向左入场。\n05   本版取消共享课堂入口；全部示例为虚构数据。','body','secondary');principles.textAutoResize='HEIGHT';principles.resize(960,150);
const swatches=al(cover,'品牌与功能色','HORIZONTAL',960,102,16);
for(const [label,key] of [['正文','ink'],['主操作','blue'],['GO','go'],['正向','green'],['反向','red'],['画布','canvas']]){
 const item=al(swatches,label,'VERTICAL',136,102,8);
 const box=track(figma.createRectangle());item.appendChild(box);box.resize(136,64);fill(box,key);box.cornerRadius=12;
 await txt(item,label+' · '+key,'caption','secondary');
}
await txt(cover,'字号与触控','section');
await txt(cover,'标题 24 / 分区 20 / 正文与按钮 16 / 标签 14 / 辅助 12','body');
await txt(cover,'4 / 8 / 12 / 16 / 24 / 32 间距；主要按钮高 52；最小热区 48。','body','secondary');
await txt(cover,'动效节奏','section');
await txt(cover,'先舒展、再停稳；主体入场完成后，课堂卡片才开始。\n使用变速曲线与轻微回弹，保留录音和确认操作的即时响应。','body','secondary');
const buttonVariants=[],buttonProps={};
for(const [name,bg,fg] of [['Primary','blue','surface'],['Secondary','surface','ink'],['Quiet','muted','secondary'],['Danger','redSoft','red'],['Disabled','muted','secondary']]){
 const c=comp('Style='+name,342,52,bg);if(name==='Secondary'){c.strokes=[paint('border')];c.strokeWeight=1}
 const t=await txt(c,'继续观察','button',fg);buttonProps[name]=property(c,t,'Label','继续观察');buttonVariants.push(c);
}
const buttonSet=variants('KDL / Button',buttonVariants,1180,64,342,52,2);
const tabs=[],tabProps={};
for(const state of ['Active','Inactive']){
 const c=comp('State='+state,132,76,state==='Active'?'ink':'surface','VERTICAL');c.paddingLeft=16;c.paddingRight=16;c.primaryAxisAlignItems='CENTER';c.counterAxisAlignItems='MIN';c.itemSpacing=4;
 c.strokes=[paint(state==='Active'?'ink':'border')];c.strokeWeight=1;
 const title=await txt(c,'足球 · 小场赛','label',state==='Active'?'surface':'ink','Title');
 const meta=await txt(c,'准备中 · 今天','caption',state==='Active'?'surface':'secondary','Meta');
 if(state==='Active')meta.opacity=.7;
 tabProps[state]={title:property(c,title,'Title','足球 · 小场赛'),meta:property(c,meta,'Meta','准备中 · 今天')};tabs.push(c);
}
const tabSet=variants('KDL / Classroom',tabs,1180,420,132,76,2);
const cards=[],cardProps={};
for(const team of ['Blue','Red'])for(const state of ['Default','Selected']){
 const c=comp('Team='+team+', State='+state,108,170,state==='Selected'?(team==='Blue'?'blueSoft':'redSoft'):'surface','VERTICAL');c.primaryAxisAlignItems='SPACE_BETWEEN';c.counterAxisAlignItems='MIN';c.paddingLeft=14;c.paddingRight=14;c.paddingTop=12;c.paddingBottom=12;c.cornerRadius=16;
 const color=team==='Blue'?'blue':'red';c.strokes=[paint(state==='Selected'?color:'border')];c.strokeWeight=state==='Selected'?2:1;
 const teamLabel=await txt(c,team==='Blue'?'蓝队':'红队','caption',color,'Team');
 const num=await txt(c,team==='Blue'?'07':'03','number',color,'Number');
 const status=await txt(c,state==='Selected'?'✓ 已选择':'点按选择','caption',state==='Selected'?color:'secondary','Status');
 cardProps[team+state]={number:property(c,num,'Number',team==='Blue'?'07':'03'),status:property(c,status,'Status',state==='Selected'?'✓ 已选择':'点按选择')};
 await c.setEffectStyleIdAsync(F.shadowStyle);cards.push(c);
}
const cardSet=variants('KDL / Subject card',cards,1180,690,108,170,4);
const chips=[],chipProps={};
for(const team of ['Blue','Red']){
 const c=comp('Team='+team,78,48,team==='Blue'?'blueSoft':'redSoft');
 c.cornerRadius=24;c.setBoundVariable('cornerRadius',vars.pill);
 const t=await txt(c,team==='Blue'?'蓝 07':'红 03','label',team==='Blue'?'blue':'red');chipProps[team]=property(c,t,'Label',t.characters);chips.push(c);
}
const chipSet=variants('KDL / Subject chip',chips,1180,1010,78,48,2);
const segments=[],segmentMap={};
for(const state of ['Reverse','Neutral','Positive','Unable']){
 const c=comp('Value='+state,306,48,'muted');c.paddingLeft=4;c.paddingRight=4;c.itemSpacing=2;
 for(const [name,key] of [['反','Reverse'],['中','Neutral'],['正','Positive']]){
   const active=state===key;
   const cell=al(c,key,'HORIZONTAL',98,40,0,active?(key==='Positive'?'green':key==='Reverse'?'red':'ink'):'muted');
   cell.cornerRadius=12;cell.primaryAxisAlignItems='CENTER';cell.counterAxisAlignItems='CENTER';
   await txt(cell,name,'button',active?'surface':'secondary');
 }
 if(state==='Unable')c.opacity=.45;
 segments.push(c);segmentMap[state]=c.id;
}
const segmentSet=variants('KDL / Direction',segments,1180,1200,306,48,2);
const checks=[];
for(const state of ['Off','On']){
 const c=comp('Checked='+state,306,48,'surface');c.primaryAxisAlignItems='MIN';c.itemSpacing=10;
 const square=al(c,'Checkbox','HORIZONTAL',24,24,0,state==='On'?'blue':'surface');square.cornerRadius=6;square.strokes=[paint(state==='On'?'blue':'border')];square.strokeWeight=1;square.primaryAxisAlignItems='CENTER';square.counterAxisAlignItems='CENTER';
 if(state==='On')await txt(square,'✓','label','surface');
 await txt(c,'无法评价','label','secondary');checks.push(c);
}
const checkSet=variants('KDL / Unable to judge',checks,1180,1490,306,48,2);
const go=[];
for(const state of ['Ready','Disabled']){
 const c=comp('State='+state,128,128,state==='Ready'?'goRing':'muted');c.cornerRadius=64;c.setBoundVariable('cornerRadius',vars.pill);
 const core=al(c,'GO core','HORIZONTAL',112,112,0,state==='Ready'?'go':'border');core.cornerRadius=56;core.primaryAxisAlignItems='CENTER';core.counterAxisAlignItems='CENTER';
 await txt(core,'GO!','number',state==='Ready'?'surface':'secondary');go.push(c);
}
const goSet=variants('KDL / GO',go,1960,64,128,128,2);
const map={button:buttonVariants.map(c=>({id:c.id,name:c.name})),buttonProps,buttonSet:buttonSet.id,tabs:tabs.map(c=>({id:c.id,name:c.name})),tabProps,tabSet:tabSet.id,cards:cards.map(c=>({id:c.id,name:c.name})),cardProps,cardSet:cardSet.id,chips:chips.map(c=>({id:c.id,name:c.name})),chipProps,directions:segmentMap,directionSet:segmentSet.id,checks:checks.map(c=>({id:c.id,name:c.name})),go:go.map(c=>({id:c.id,name:c.name})),cover:cover.id};
return {createdNodeIds:created,mutatedNodeIds:mutated,components:map,counts:{componentSets:7,variants:21},page:page.id};
