// Keep the distant starfield fixed. Only the astrolabe follows the subject.
function star(g,x,y,s){
  g.save();g.translate(x,y);g.scale(.76*s,s);
  g.beginPath();g.moveTo(0,-1);
  for(let i=0;i<4;i++){
    g.quadraticCurveTo(.06,-.08,1,0);
    g.rotate(Math.PI/2);
  }
  g.fill();g.restore();
}

function backdrop(canvas){
  const g=canvas.getContext('2d'), w=canvas.width,h=canvas.height;
  const bg=g.createRadialGradient(w/2,h*.34,0,w/2,h*.34,Math.max(h*.83,w*.54));
  bg.addColorStop(0,'#754447'); bg.addColorStop(.35,'#412b39');
  bg.addColorStop(.74,'#221d2d'); bg.addColorStop(1,'#11121f');
  g.save();
  g.fillStyle=bg; g.fillRect(0,0,w,h);
  let seed=372;
  const rand=()=> (seed=seed*16807%2147483647)/2147483647;
  g.fillStyle='#ffdda1';
  for(let i=0;i<730;i++){
    const x=rand()*w, y=rand()*h, s=.4+rand()**5*1.6;
    g.globalAlpha=.12+.65*rand();
    if(i%21===0) star(g,x,y,s*5);
    else {g.beginPath();g.arc(x,y,s,0,Math.PI*2);g.fill();}
  }
  g.restore();
}

// The engraving is cached per pixel radius as two white masks: thin lines
// and a wide blurred glow. Each frame rotates and tints them. Gold lines on
// an amber glow read on pale and dark desktops without a grey fill behind.
let dialPlates;
function dialPlate(r){
  if(dialPlates?.r===r) return dialPlates;
  const tau=2*Math.PI, line=1.1*devicePixelRatio**.5;
  const half=Math.ceil(1.29*r+8*line);
  function layer(width,blur){
    const c=document.createElement('canvas');
    c.width=c.height=2*half;
    const g=c.getContext('2d');
    g.translate(half,half);g.scale(r,r);
    g.strokeStyle=g.fillStyle='#fff';
    g.shadowColor='#fff';g.shadowBlur=blur;
    g.lineWidth=width/r;
    function arc(x,y,radius,a=0,b=tau){
      g.beginPath();g.arc(x,y,radius,a,b);g.stroke();
    }
    g.globalAlpha=.6;arc(0,0,.98);arc(0,0,1);arc(0,0,.814);
    g.globalAlpha=.3;arc(0,0,.805);arc(0,0,1.29);
    for(let i=0;i<144;i++){
      g.globalAlpha=1;
      if(i%18===0){
        arc(1.1,0,.052);
        star(g,1.1,0,.041);
        g.globalAlpha=.3;
        arc(.925,0,.418,1.83,tau-1.83);
        g.beginPath();g.moveTo(1,0);g.lineTo(1.048,0);g.stroke();
        g.beginPath();g.moveTo(1.152,0);g.lineTo(1.29,0);g.stroke();
      } else if(i%6===0) star(g,1.044,0,.013);
      g.rotate(tau/144);
    }
    for(const major of [false,true]){
      g.beginPath();
      for(let i=0;i<144;i++){
        if((i%6===0)!==major) continue;
        const a=i*tau/144, x=Math.cos(a),y=Math.sin(a);
        const radius=major?.923:.963;
        g.moveTo(.98*x,.98*y);g.lineTo(radius*x,radius*y);
      }
      g.globalAlpha=major?1:.5;
      g.stroke();
    }
    return c;
  }
  const tint=document.createElement('canvas');
  tint.width=tint.height=2*half;
  return dialPlates={r,half,line,tint,core:layer(line,0),glow:layer(1.8*line,2*line)};
}

function dialPaint(g,plate,mask,color,alpha){
  const t=plate.tint.getContext('2d');
  t.globalCompositeOperation='copy';t.drawImage(mask,0,0);
  t.globalCompositeOperation='source-in';t.fillStyle=color;
  t.fillRect(0,0,plate.tint.width,plate.tint.height);
  g.globalAlpha=alpha;
  g.drawImage(plate.tint,-plate.half,-plate.half);
}

// A small astrolabe projected on the floor, centred between the shoes, and
// a contact shadow only as wide as the soles.
function dialGround(g,x,y,scale,angle,core,glow,alpha,line){
  const tau=2*Math.PI, rx=205*scale, ry=.2*rx;
  for(const [fx,fy,sx,sy,a] of [[476,1508,50,7,.34],[540,1467,22,4,.22]]){
    g.save();g.translate((fx-505)*scale+x,(fy-1500)*scale+y);g.scale(sx*scale,sy*scale);
    const s=g.createRadialGradient(0,0,0,0,0,1);
    s.addColorStop(0,'rgba(72,30,20,'+a+')');s.addColorStop(1,'rgba(72,30,20,0)');
    g.fillStyle=s;g.fillRect(-1,-1,2,2);g.restore();
  }
  g.save();g.translate(x,y);g.scale(rx,ry);g.rotate(-.6*angle);
  g.beginPath();
  for(const radius of [1,.86]){g.moveTo(radius,0);g.arc(0,0,radius,0,tau);}
  for(let i=0;i<48;i++){
    const a=i*tau/48, c=Math.cos(a), s=Math.sin(a), end=i%4?.92:.97;
    g.moveTo(.86*c,.86*s);g.lineTo(end*c,end*s);
  }
  g.restore();
  g.lineCap='round';
  g.strokeStyle=glow;g.lineWidth=1.8*line;g.globalAlpha=.35*alpha;
  g.shadowColor=glow;g.shadowBlur=2*line;g.stroke();
  g.shadowBlur=0;
  g.strokeStyle=g.fillStyle=core;g.lineWidth=line;g.globalAlpha=alpha;g.stroke();
  for(let i=0;i<4;i++){
    const a=i*tau/4-.6*angle+tau/8;
    star(g,x+Math.cos(a)*.93*rx,y+Math.sin(a)*.93*ry,10*scale);
  }
  g.globalAlpha=1;
}

function dial(canvas,view,state,transparent=false){
  const g=canvas.getContext('2d'), w=canvas.width,h=canvas.height;
  const tau=2*Math.PI, scale=h/view.h, r=342*scale;
  const cx=w/2+(520-view.x)*scale, cy=h/2+(263-view.y)*scale;
  const {working,waiting,failed,done,sleep}=state.weights;
  const pulse=waiting*(.5-.5*Math.cos(state.time*2.56));
  // Mix per-state colours by weight. A straight gold-to-blue ramp turned the
  // sleeping dial grey.
  const tones=[[1-working-failed-sleep,[240,178,92],[214,124,46]],[working,[146,200,234],[80,170,230]],
    [failed,[126,170,234],[64,112,196]],[sleep,[180,166,236],[118,96,206]]];
  const mix=k=>'rgb('+[0,1,2].map(i=>Math.round(tones.reduce((sum,[w,...c])=>sum+Math.max(0,w)*c[k][i],0)
    /tones.reduce((sum,[w])=>sum+Math.max(0,w),0))).join(',')+')';
  const ink=mix(0), halo=mix(1);
  const strength=Math.max(.3,.74+.18*working+.18*done-.3*sleep);
  g.clearRect(0,0,w,h);
  g.save();
  const cool=failed+.54*sleep;
  if(!transparent && cool>.001){
    g.globalAlpha=cool*.52;g.fillStyle='#112a47';g.fillRect(0,0,w,h);
  }
  const plate=dialPlate(r);
  dialGround(g,w/2+(505-view.x)*scale,h/2+(1500-view.y)*scale,scale,state.angle,ink,halo,.8*strength,plate.line);
  g.translate(cx,cy);g.rotate(state.angle);
  dialPaint(g,plate,plate.glow,halo,.35*strength);
  dialPaint(g,plate,plate.core,ink,strength);
  g.scale(r,r);
  g.strokeStyle=g.fillStyle=ink;
  if(waiting>.001){
    g.beginPath();
    for(let i=0;i<144;i+=6){
      const a=i*tau/144, x=Math.cos(a),y=Math.sin(a);
      g.moveTo(.98*x,.98*y);g.lineTo(.923*x,.923*y);
    }
    g.globalAlpha=.1*waiting+.9*pulse;
    g.lineWidth=2.9/r;
    g.strokeStyle='#fff1b3';g.shadowColor='#ffbb41';g.shadowBlur=11*scale;
    g.stroke();g.stroke();
    g.shadowBlur=0;
  }
  if(working>.001){
    g.fillStyle='#e3f6ff';
    for(let i=0;i<72;i++){
      const u=(state.time*(.21+.03*(i%5))+i*.618)%1;
      const a=i*2.4-u*.4;
      const radius=.99+u*(.1+.07*(i%4));
      g.globalAlpha=working*Math.sin(u*Math.PI)*.93;
      star(g,Math.cos(a)*radius,Math.sin(a)*radius,(i%5===0?.013:.005)*(.65+u));
    }
  }
  g.restore();
}
