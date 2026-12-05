import { element } from './components.js';

// Named, discrete choices. The range is an input style, not a numeric score.
const directions=[['reverse','反向'],['neutral','中性'],['support','正向']];
export function createDirectionSlider({id,value,title,onChange}) {
  const root=element('div',{className:'fusion-direction'});
  const row=element('div',{className:'fusion-direction-label'});
  const label=element('label',{for:id,text:'教师判断'}),output=element('output',{for:id,id:id+'-value'});
  row.append(label,output);
  const control=element('div',{className:'fusion-direction-control'});
  const rail=element('span',{className:'fusion-direction-rail','aria-hidden':'true'});
  for(let index=0;index<directions.length;index++){const tick=element('i');tick.style.left=`${index/2*100}%`;rail.append(tick);}
  const input=element('input',{type:'range',id,testId:id,min:'0',max:'2',step:'1','aria-label':title+' · 教师判断'});
  const initial=directions.findIndex(([key])=>key===value);
  input.value=String(initial<0?1:initial);
  const labels=element('div',{className:'fusion-direction-stops','aria-hidden':'true'});
  for(const [,text]of directions)labels.append(element('span',{text}));
  const unavailableLabel=element('label',{className:'fusion-direction-unavailable'});
  const unavailable=element('input',{type:'checkbox',id:id+'-unavailable',testId:id+'-unavailable','aria-label':title+' · 无法评价'});
  unavailable.checked=value==='not_evaluable';
  unavailableLabel.append(unavailable,element('span',{text:'无法评价'}));
  function sync(notify=false){
    const index=Number(input.value),[direction,directionText]=directions[index];
    const key=unavailable.checked?'not_evaluable':direction,text=unavailable.checked?'无法评价':directionText;
    root.style.setProperty('--direction-progress',`${index/2*100}%`);
    root.classList.toggle('is-unavailable',unavailable.checked);input.disabled=unavailable.checked;
    output.textContent=text;input.setAttribute('aria-valuetext',directionText);
    [...labels.children].forEach((node,i)=>node.classList.toggle('is-current',!unavailable.checked&&i===index));
    if(notify)onChange(key,text);
  }
  input.addEventListener('input',()=>sync(true));
  unavailable.addEventListener('change',()=>sync(true));
  control.append(rail,input);root.append(row,control,labels,unavailableLabel);sync();
  return root;
}
