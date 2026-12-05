import { createApp, h, nextTick, ref } from 'vue';
import StudentCardScene from '../../frontend-pilot/src/components/StudentCardScene.vue';
import StudentCardSurface from '../../frontend-pilot/src/components/StudentCardSurface.vue';
import KdlDialog from '../../frontend-pilot/src/ui/components/KdlDialog.vue';
import KdlDialogHost from '../../frontend-pilot/src/ui/components/KdlDialogHost.vue';
import KdlBackButton from '../../frontend-pilot/src/ui/components/KdlBackButton.vue';
import KdlButton from '../../frontend-pilot/src/ui/components/KdlButton.vue';
import { createCardScene } from '../../frontend-pilot/src/cards/scene.ts';
let app, scene, entry, dialog, surface, home, motion, original, dialogRef, shown, closeStartJump;
export async function mount(){
  scene=createCardScene();entry=scene.create({id:'fictional-student',name:'虚构学生',number:'03',tone:'green',caption:'查看观察记录',testId:'fictional-student-card'});entry.pose={left:90,top:70,angle:-6,layer:0};
  dialogRef=ref();shown=ref(false);motion=undefined;dialog=undefined;closeStartJump=undefined;
  const surfaceRef=ref(),homeRef=ref();
  app=createApp({setup(){return()=>h('section',{class:'online-classroom-hub pilot-shell'},[
    h('header',{class:'online-heading'},[h('h1','虚构课堂 · 学生记录')]),
    h('div',{class:'online-student-deck',style:{flex:1}},[h('div',{ref:homeRef,class:'online-student-fan',style:{position:'relative',height:'360px'}})]),
    h(StudentCardScene,{scene}),
    h(KdlDialogHost),
    shown.value?h(KdlDialog,{ref:dialogRef,class:'online-dialog online-material-dialog pilot-reader',title:'学生观察记录',variant:'custom',trigger:original,'data-testid':'fictional-student-detail',
      async createMotion(context){dialog=context.panel;surface=surfaceRef.value;motion=await surface.start(dialog,original);return {...motion,close(){const before=dialog.getBoundingClientRect(),work=motion.close(),after=dialog.getBoundingClientRect();closeStartJump=Math.max(...['left','top','width','height'].map(key=>Math.abs(before[key]-after[key])));return work;}};},onClose(){shown.value=false;}},{default:()=>[
      h(StudentCardSurface,{ref:surfaceRef,enabled:true},{default:()=>h('div',{class:'pilot-reader-body'},[
        h('header',{class:'online-material-header'},[h(KdlBackButton,{'data-testid':'online-materials-close',onClick:()=>dialogRef.value.close('back')}),h('div',[h('h2','学生观察记录'),h('p',{class:'online-caption'},'虚构课堂 · 03号学生')])]),
        h('main',{class:'pilot-reader-content'},[h('article',{class:'online-card pilot-detail-card'},[
          h('h3',{style:{margin:'0',fontSize:'17px'}},'观察记录与原话'),h('div',{class:'pilot-scroll pilot-text'},[
            h('p',{'data-testid':'detail-reading-copy'},'这是虚构学生的观察记录。传球后主动跑向空位，并提醒同伴及时配合。文字保持清楚，四周留有阅读空间。'),
            h('p','首次文字与原音保持原样；这里仅检查学生详情的呈现与返回动画。')]),
          h('footer',{class:'online-actions'},[h(KdlButton,{tone:'blue'},{default:()=> '来源与历史'}),h(KdlButton,null,{default:()=> '查看记录'})])])])
      ])})]}):null
  ]);}});app.mount(document.querySelector('#mount'));await nextTick();home=homeRef.value;entry.home=home;entry.target=home;await nextTick();original=entry.node;return {source:original.getBoundingClientRect().toJSON()};
}
export async function open(){original.focus();shown.value=true;await nextTick();const started=performance.now();while(!motion){if(performance.now()-started>3000)throw Error('CARD_DETAIL_MOTION_NOT_READY');await new Promise(requestAnimationFrame);}return {same:dialog.querySelector('.candidate-card')===original,actualHost:dialog.parentElement===document.querySelector('[data-kdl-dialog-host]'),role:dialog.getAttribute('role'),nativeDialogs:document.querySelectorAll('dialog').length};}
export async function read(){await motion.opening;return measure();}
export function measure(){const back=dialog.querySelector('.online-card-detail-back'),rotor=dialog.querySelector('.online-card-detail-rotor'),text=dialog.querySelector('[data-testid="detail-reading-copy"]'),header=dialog.querySelector('.online-material-header'),box=dialog.getBoundingClientRect(),b=back.getBoundingClientRect(),t=text.getBoundingClientRect(),head=header.getBoundingClientRect(),s=parseFloat(getComputedStyle(dialog).scale)||1;return {state:dialog.dataset.motionState,reading:dialog.dataset.detailReading,dialog:box.toJSON(),back:b.toJSON(),text:t.toJSON(),header:head.toJSON(),padding:getComputedStyle(back).padding,gap:getComputedStyle(back).gap,rotorTransform:getComputedStyle(rotor).transform,rotorStyle:getComputedStyle(rotor).transformStyle,backTransform:getComputedStyle(back).transform,filter:getComputedStyle(text).filter,headerInset:(head.left-b.left)/s,textInset:(t.left-b.left)/s,textRightInset:(b.right-t.right)/s,same:dialog.querySelector('.candidate-card')===original};}
export async function sampleOpening(){const samples=[],started=performance.now();while(performance.now()-started<850&&dialog.dataset.motionState!=='open'){await new Promise(requestAnimationFrame);const rotor=dialog.querySelector('.online-card-detail-rotor');samples.push({at:performance.now()-started,rotation:new DOMMatrix(getComputedStyle(rotor).transform).m11,rect:dialog.getBoundingClientRect().toJSON()});}await motion.opening;return {samples,final:measure()};}
export async function close(){const work=dialogRef.value.close('back'),started=performance.now(),samples=[];while(performance.now()-started<500&&dialog.isConnected){await new Promise(requestAnimationFrame);const node=dialog.querySelector('.online-card-detail-rotor');if(node&&dialog.dataset.motionState==='closing')samples.push({rotation:new DOMMatrix(getComputedStyle(node).transform).m11,rect:dialog.getBoundingClientRect().toJSON()});}await work;await nextTick();return {jump:closeStartJump,samples,same:entry.node===original&&original.parentElement===home,focus:document.activeElement===original};}
export async function resizeReading(){await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));return measure();}
export function destroy(){app?.unmount();scene?.dispose();}
