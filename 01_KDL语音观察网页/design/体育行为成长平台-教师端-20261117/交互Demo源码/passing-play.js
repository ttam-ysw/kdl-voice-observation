// Half-court sketch for the three-player pass-and-move task.
function drawPassingPlay(canvas){
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  const palette=getComputedStyle(canvas);
  const blue=palette.getPropertyValue("--kdl-ui-blue").trim();
  const red=palette.getPropertyValue("--kdl-ui-red").trim();
  ctx.setTransform(canvas.width/136,0,0,canvas.height/100,0,0);
  ctx.clearRect(0,0,136,100);
  ctx.lineJoin="round";
  ctx.lineCap="round";
  ctx.strokeStyle=palette.getPropertyValue("--court-line").trim();
  ctx.lineWidth=.95;
  ctx.strokeRect(4,5,128,90);
  ctx.strokeRect(55,5,26,35);
  ctx.beginPath();
  ctx.arc(68,40,13,0,Math.PI);
  ctx.moveTo(12,5);
  ctx.lineTo(12,20);
  ctx.bezierCurveTo(19,80,117,80,124,20);
  ctx.lineTo(124,5);
  ctx.moveTo(54,95);
  ctx.arc(68,95,14,Math.PI,2*Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(61,10);
  ctx.lineTo(75,10);
  ctx.moveTo(71,14);
  ctx.arc(68,14,3,0,2*Math.PI);
  ctx.stroke();

  function arrow(x1,y1,x2,y2,color,dashed){
    const angle=Math.atan2(y2-y1,x2-x1);
    ctx.strokeStyle=color;
    ctx.lineWidth=1.8;
    ctx.setLineDash(dashed?[3,3.8]:[]);
    ctx.beginPath();
    ctx.moveTo(x1,y1);
    ctx.lineTo(x2,y2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x2-6*Math.cos(angle-.54),y2-6*Math.sin(angle-.54));
    ctx.lineTo(x2,y2);
    ctx.lineTo(x2-6*Math.cos(angle+.54),y2-6*Math.sin(angle+.54));
    ctx.stroke();
  }
  arrow(45,72,94,50,blue,false);
  arrow(34,68,17,35,red,true);
  for(const [x,y] of [[38,75],[102,46],[87,25]]){
    ctx.beginPath();
    ctx.arc(x,y,4.5,0,2*Math.PI);
    ctx.fillStyle=palette.getPropertyValue("--kdl-ui-ink").trim();
    ctx.fill();
    ctx.lineWidth=1.1;
    ctx.strokeStyle=palette.getPropertyValue("--kdl-ui-surface").trim();
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(38,75,7.4,0,2*Math.PI);
  ctx.lineWidth=1.5;
  ctx.strokeStyle=red;
  ctx.stroke();
}
