import { createFusionPortal } from './fusion-portal.js';
import { createFusionMock, scenes } from './m027-mock.js';
const requested=new URLSearchParams(location.search).get('scenario');
const scene=scenes.some(([key])=>key===requested)?requested:'normal';
const portal=createFusionPortal({account:'林老师',candidateRoster:['蓝07','红03','绿12'],
 classes:[{id:1,title:'足球 · 小场比赛',selected:['蓝07'],controller:createFusionMock(scene,{observer:'林老师'})}],
 createController:c=>createFusionMock('empty',{title:c.title,subjects:c.selected,observer:'林老师'}),scenes,requested});
window.addEventListener('pagehide',()=>portal.destroy(),{once:true});
