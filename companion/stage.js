async function preview(){
  const canvas=document.querySelector('#mage'), sky=document.querySelector('#sky');
  const magic=document.querySelector('#magic');
  const orbit=document.querySelector('#orbit');
  const art=new Image();
  art.src=mageArt;
  await art.decode();
  const source=document.createElement('canvas');
  source.width=art.width;source.height=art.height;
  const ctx=source.getContext('2d');
  ctx.drawImage(art,0,0);
  const pixels=ctx.getImageData(0,0,art.width,art.height).data;
  const draw=mageRig(canvas,art), player=magePerformance();
  const pause=document.querySelector('#pause'), compare=document.querySelector('#compare');
  const menu=document.querySelector('aside'), select=document.querySelector('select');
  const icons={
    idle:'M12 1Q13 11 22 12Q13 13 12 23Q11 13 2 12Q11 11 12 1Z',
    thinking:'M8 17C8 14 5 13 5 9A7 7 0 1 1 19 9C19 13 16 14 16 17Z M9 20H15M11 22H13 M12 6V12M9 9H15',
    working:'M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20',
    waiting:'M13 11a5.5 5.5 0 1 1 1 1L5 21H2V18L10 10 M5 16l3 3',
    done:'M20 7L10 17L5 12 M21 12A9 9 0 1 1 16 4',
    failed:'M12 2L22 20H2Z M12 8v5m0 3v.3',
    sleep:'M13 2A10 10 0 1 0 22 15A10 10 0 0 1 13 2 M18 4v6M15 7h6',
    cycle:'M3 10a9 9 0 0 1 16-4l2 3 M21 4v5h-5 M21 14a9 9 0 0 1-16 4l-2-3 M3 20v-5h5'
  };
  const modes=Object.keys(mageActivities);
  let activity='idle', cycling=false, elapsed=0;
  let view, pointer, state=player.advance(0), last=0, paused=false, original=false, mode='half', frame;
  let zoom=1, offset=[0,0], pressed, lookTime=0;
  for(const [id,label] of Object.entries({...mageActivities,cycle:'轮播'})){
    const button=document.createElement('button');
    button.dataset.status=id;
    button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[id]+'"/></svg><span>'+label+'</span>';
    if(id==='cycle') button.id='cycle';
    button.onclick=()=>choose(id);
    menu.append(button);select.add(new Option(label,id));
  }
  function sync(){
    for(const button of menu.children) {
      const id=button.dataset.status;
      button.setAttribute('aria-pressed',String(id==='cycle'?cycling:id===activity));
    }
    select.value=cycling?'cycle':activity;
    select.options[select.length-1].textContent=cycling?'轮播 · '+mageActivities[activity]:'轮播';
  }
  function choose(id) {
    if(id==='cycle') cycling=!cycling;
    else if(Object.hasOwn(mageActivities,id)) {cycling=false;activity=id;}
    else return;
    elapsed=0;
    player.setStatus(activity);
    sync();
  }
  select.onchange=()=>choose(select.value);
  window.addEventListener('mage-status',e=>choose(e.detail));
  if(location.hash==='#cycle') choose('cycle');
  else sync();
  function scene(){
    return {x:view.x-offset[0],y:view.y-offset[1],w:view.w/zoom,h:view.h/zoom};
  }
  function show(){
    const camera=scene();
    dial(orbit,camera,state);
    if(original){
      const scale=orbit.height/camera.h;
      orbit.getContext('2d').drawImage(art,orbit.width/2-camera.x*scale,
        orbit.height/2-camera.y*scale,1024*scale,1536*scale);
    }else{
      draw(state,camera);
      mageMagic(magic,camera,state);
      canvas.dataset.activity=state.activity;
      canvas.dataset.action=state.action;
    }
  }
  function resize(){
    const ratio=Math.min(2,devicePixelRatio);
    const w=canvas.width=sky.width=orbit.width=magic.width=Math.round(innerWidth*ratio);
    const h=canvas.height=sky.height=orbit.height=magic.height=Math.round(innerHeight*ratio);
    const [height,width,x,top]=mode==='full'?[1572,922,523,-12]:mode==='half'?[856,700,518,-47]:[435,556,516,-32];
    const scale=Math.min(Math.max(1,h-75*ratio)/height,w/width);
    view={x,y:height/2+top+37.5*ratio/scale,w:w/scale,h:h/scale};
    backdrop(sky);
    canvas.hidden=magic.hidden=original;
    show();
  }
  function loop(t){
    const dt=last?Math.min(.1,(t-last)/1000):0;
    elapsed+=dt;
    if(cycling&&elapsed>=3.4){
      elapsed=0;activity=modes[(modes.indexOf(activity)+1)%modes.length];
      player.setStatus(activity);sync();
    }
    state=player.advance(dt,t-lookTime<4000?pointer:null);
    last=t;show();
    frame=requestAnimationFrame(loop);
  }
  function refresh(){
    cancelAnimationFrame(frame);last=0;
    show();
    if(!paused&&!original&&!document.hidden) frame=requestAnimationFrame(loop);
  }
  pause.onclick=()=>{
    paused=!paused;pause.textContent=paused?'继续':'暂停';refresh();
  };
  compare.onclick=()=>{
    original=!original;
    compare.setAttribute('aria-pressed',String(original));
    compare.textContent=original?'动画':'原画';
    pause.disabled=original;canvas.hidden=magic.hidden=original;refresh();
  };
  const reset=document.querySelector('#reset');
  function center(){
    offset=[0,0];zoom=1;pressed=null;reset.textContent='100%';show();
  }
  reset.onclick=center;
  function pan(x,y){
    const {w,h}=scene();
    offset=[Math.max(view.x-915-.3*w,Math.min(view.x-145+.3*w,x)),
            Math.max(view.y-1480-.3*h,Math.min(view.y-50+.3*h,y))];
  }
  function magnify(factor,x=innerWidth/2,y=innerHeight/2){
    const before=scene();
    zoom=Math.max(.5,Math.min(3,zoom*factor));
    const after=scene();
    pan(offset[0]+(after.w-before.w)*(x/innerWidth-.5),
        offset[1]+(after.h-before.h)*(y/innerHeight-.5));
    reset.textContent=Math.round(100*zoom)+'%';
    show();
  }
  document.querySelector('#in').onclick=()=>magnify(1.2);
  document.querySelector('#out').onclick=()=>magnify(1/1.2);
  let gestureScale=0;
  addEventListener('gesturestart',e=>{e.preventDefault();gestureScale=e.scale;});
  addEventListener('gesturechange',e=>{
    e.preventDefault();
    magnify(e.scale/gestureScale,e.clientX,e.clientY);
    gestureScale=e.scale;
  });
  addEventListener('gestureend',()=>gestureScale=0);
  addEventListener('wheel',e=>{
    if(e.target.closest('select,button'))return;
    e.preventDefault();
    if(gestureScale)return;
    const rate=e.ctrlKey ? .01 : e.deltaMode===1 ? .045 : .0016;
    magnify(Math.exp(-e.deltaY*rate),e.clientX,e.clientY);
  },{passive:false});
  document.querySelectorAll('[data-camera]').forEach(button=>button.onclick=()=>{
    mode=button.dataset.camera;center();
    document.querySelectorAll('[data-camera]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
    resize();
  });

  // Hit-test against the original silhouette, in the selected camera's units.
  function hit(e){
    const world=scene();
    const x=world.x+(e.clientX/innerWidth-.5)*world.w;
    const y=world.y+(e.clientY/innerHeight-.5)*world.h;
    if(x<0||y<0||x>=art.width||y>=art.height||pixels[(Math.floor(y)*art.width+Math.floor(x))*4+3]<50)return '';
    if(y<121+state.dip&&x>414&&x<655)return 'pet';
    if(y>279&&y<487&&Math.abs(x-380-(y-390)*.35)<57)return 'book';
    return 'tap';
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    const part=hit(e);
    canvas.setPointerCapture(e.pointerId);
    pressed={part,x:e.clientX,y:e.clientY,origin:offset,previous:e.clientX,t:e.timeStamp};
  };
  canvas.onpointermove=e=>{
    if(!e.isPrimary)return;
    if(pressed){
      const dx=e.clientX-pressed.x,dy=e.clientY-pressed.y;
      if(Math.hypot(dx,dy)>5)pressed.dragging=true;
      if(pressed.dragging){
        const unit=scene().w/innerWidth;
        pan(pressed.origin[0]+dx*unit,pressed.origin[1]+dy*unit);
        if(paused)show();
        else if(pressed.part)player.drag(1000*(e.clientX-pressed.previous)/Math.max(1,e.timeStamp-pressed.t));
        pressed.previous=e.clientX;pressed.t=e.timeStamp;
        canvas.style.cursor='grabbing';return;
      }
    }
    const world=scene();
    const x=innerWidth*(.5+(521-world.x)/world.w);
    const y=innerHeight*(.5+(141-world.y)/world.h);
    pointer=[Math.tanh((e.clientX-x)/(.3*innerWidth)),Math.tanh((e.clientY-y)/(.4*innerHeight))];
    lookTime=performance.now();
    const part=hit(e);
    canvas.style.cursor=part==='tap'?'grab':part?'pointer':'default';
  };
  canvas.onpointerup=e=>{
    if(!pressed||!e.isPrimary)return;
    if(!paused&&!pressed.dragging&&pressed.part)player.touch(pressed.part);
    pressed=null;canvas.style.cursor='default';
  };
  canvas.onlostpointercapture=()=>pressed=null;
  canvas.ondblclick=e=>{if(!hit(e))center();};
  canvas.onpointerleave=()=>pointer=undefined;
  addEventListener('resize',resize);
  document.addEventListener('visibilitychange',refresh);
  resize();refresh();
}
preview();
