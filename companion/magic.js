// Foreground only. The sigils and the illustrated book use the same world units.
function mageMagic(canvas, view, state) {
  const g=canvas.getContext('2d');
  const {width,height}=canvas, scale=height/view.h;
  const {weights:w,time:t,age,since}=state;
  const {sin,cos,PI,min,max}=Math;
  const tau=2*PI;
  g.clearRect(0,0,width,height);
  g.save();
  g.translate(width/2-view.x*scale,height/2-view.y*scale);
  g.scale(scale,scale);
  g.lineCap='round'; g.lineJoin='round';
  const gold='#ffe2a0', frost='#cdeaff', rose='#ffb19a';
  function draw(opacity,x,y,color,fn){
    if(opacity<.003)return;
    g.save(); g.translate(x,y); g.globalAlpha=min(1,opacity);
    g.strokeStyle=g.fillStyle=color;g.lineWidth=1.35;
    g.shadowColor=color;g.shadowBlur=4*scale;
    fn();g.restore();
  }
  function star(x,y,r){
    g.save();g.translate(x,y);g.scale(r*.72,r);
    g.beginPath();g.moveTo(0,-1);
    for(let i=0;i<4;i++){
      g.quadraticCurveTo(.08,-.08,1,0);
      g.rotate(PI/2);
    }
    g.fill();g.restore();
  }
  function arc(r,a=0,b=tau){
    g.beginPath();g.arc(0,0,r,a,b);g.stroke();
  }
  function halo(radius,color){
    const glow=g.createRadialGradient(0,0,0,0,0,radius);
    glow.addColorStop(0,color+'60');glow.addColorStop(.56,color+'15');glow.addColorStop(1,color+'00');
    g.save();g.fillStyle=glow;g.shadowBlur=0;g.fillRect(-radius,-radius,radius*2,radius*2);g.restore();
  }
  function seal(r,speed){
    g.save();g.rotate(t*speed);g.lineWidth=.85;
    arc(r);
    for(let i=0;i<8;i++){
      g.rotate(PI/4);arc(r-4,.12,.66);
      if(i%2)star(0,-r,4);
      else g.stroke(new Path2D('M0 '+(-r-6)+'l3 6 -3 6 -3 -6Z'));
    }
    g.restore();
  }
  function sparks(count,phase,range){
    for(let i=0;i<count;i++){
      const u=(phase+i*.618)%1;
      const a=i*2.4+.31*t, r=range*(.36+.64*u);
      star(r*cos(a),r*sin(a)-12*u,(2+i%5)*sin(u*PI));
    }
  }
  const hush=1-min(1,w.pet+w.pout+w.book+w.tap);
  const bx=332+state.turn, by=164+4*sin(t*1.7);
  draw(w.thinking*hush,bx+9,by-12,gold,()=>{
    halo(47,gold);
    for(let i=0;i<3;i++){
      g.save();g.rotate(PI*i/3+t*.2);g.scale(1,.38);
      g.lineWidth=.9;arc(32);g.restore();
      star(27*cos(t*1.5+i*2.094),19*sin(t*1.5+i*2.094),5);
    }
    star(0,0,9+2*sin(t*2.3));
  });
  draw(w.working*hush,bx,by,frost,()=>{
    halo(74,'#61bafa');seal(53,.27);sparks(11,t*.38,76);
    // A translucent leaf turns around the spine. The edge curls as it crosses.
    g.translate(0,7);g.rotate(-.1);
    for(const side of [-1,1]){
      g.save();g.scale(side,1);
      const page=new Path2D('M0 -15 Q13 -25 31 -20 L31 14 Q16 9 0 18Z');
      g.fillStyle='#85bbf040';g.fill(page);g.stroke(page);
      g.stroke(new Path2D('M31 -15 L35 -14 L35 19 Q18 13 0 21'));
      g.lineWidth=.85;
      for(let j=0;j<4;j++){
        const y=-10+j*5.5;
        g.beginPath();g.moveTo(6,y);g.quadraticCurveTo(15,y-4,25,y-3);g.stroke();
      }
      g.restore();
    }
    const a=PI*(.5-.5*cos(PI*((t*.78)%1)));
    const x=30*cos(a),y=-21-17*sin(a);
    g.beginPath();g.moveTo(0,-15);
    g.quadraticCurveTo(x*.45+7*sin(a),y-5,x,y);g.lineTo(x,y+33);
    g.quadraticCurveTo(x*.5+7*sin(a),y+30,0,18);g.closePath();
    g.fillStyle='#bde5ffaa';g.fill();g.stroke();
  });
  const right=728;
  draw(w.waiting*hush,right,135+5*sin(t*1.9),gold,()=>{
    halo(66+14*sin(t*3),gold);seal(42,-.24);
    g.rotate(.47);g.translate(0,-12);g.lineWidth=2;arc(11);
    star(0,0,5);g.stroke(new Path2D('M0 11V38 M0 28H8V32 M0 37H10'));
  });
  draw(w.done*hush,right,127,gold,()=>{
    halo(66,gold);seal(35,.15);
    for(let i=0;i<8;i++){
      g.rotate(PI/4);g.stroke(new Path2D('M0 -6Q-9 -14 0 -26Q9 -14 0 -6Z'));
    }
    star(0,0,10);
  });
  draw(w.done*max(0,1-age/3.6),525,239,gold,()=>sparks(39,t*.26,310));
  draw(w.failed*hush,right,141,rose,()=>{
    halo(53,rose);g.rotate(-.18);
    arc(33,.17,2.8);arc(33,PI+.17,tau-.35);
    g.stroke(new Path2D('M-17 -9L0 -25L16 -9L10 -3L-4 -5L4 3L-9 6L-17 -9 M-16 0L-11 10L4 7L0 13L11 5L19 10L3 28Z'));
    star(-33,13,6);star(32,-14,5);
  });
  draw(w.sleep*hush,right-14,102+5*sin(t),frost,()=>{
    halo(56,frost);g.fill(new Path2D('M7 -24A25 25 0 1 0 24 9Q-5 18 7 -24'));
    star(18,-11,7);star(30,-23,3.5);star(-25,22,4);
  });
  draw(w.book,369+state.hold*6,361-state.hold*7,gold,()=>{
    halo(54,gold);star(0,0,9+6*sin(since*4));sparks(11,since*.57,90);
  });
  draw(w.pet+w.tap,666,109-31*min(since,1.75),'#ffcab5',()=>{
    halo(39,rose);
    g.scale(.84,.84);g.rotate(.18);
    g.fill(new Path2D('M0 15C-32 -6 -10 -22 0 -9C10 -22 32 -6 0 15'));
    star(22,-14,5);star(-23,5,4);
  });
  draw(w.pout,671,90,rose,()=>{
    g.rotate(.32+.1*sin(12*t));g.lineWidth=2.6;
    for(let i=0;i<4;i++){
      g.rotate(PI/2);g.stroke(new Path2D('M3 -14Q2 -3 14 -3'));
    }
  });
  g.restore();
}
