// Radians and original illustration pixels. Simulate springs at a fixed rate
// to keep the same secondary motion on 60 Hz and 120 Hz displays.
function mageMotion(random = Math.random) {
  const sin=Math.sin, cos=Math.cos;
  const step=1/120, p=new Float64Array(12), v=new Float64Array(12);
  let time=0, remainder=0, nextBlink=1.62, length=.324;
  let look=[0,0], nextLook=1.55;
  function spring(i,goal,omega,damping){
    v[i]+=step*(omega*omega*(goal-p[i])-2*omega*damping*v[i]);
    p[i]+=step*v[i];
  }
  function advance(dt,pointer){
    remainder+=dt;
    while(remainder>=step){
      time+=step; remainder-=step;
      if(time>nextBlink+length){
        nextBlink=time+2.8+random()*3.2;
        length=.28+random()*.085;
      }
      if(time>nextLook){
        nextLook=time+1.8+random()*2.9;
        look=[random()*1.35-.9,random()*1.04-.23];
      }
      const [x,y]=pointer||look;
      spring(8,x,32,1); spring(9,y,32,1);
      spring(10,x,5.3,.89); spring(11,y,4.1,.91);
      const wind=sin(1.28*time)+.43*sin(2.21*time-.93)+.2*cos(3.54*time);
      const sway=.67*sin(time*1.03+.72)+.33*cos(time*1.71);
      const inertia=.0019*v[10];
      spring(0,.016*wind-.003*sway+inertia,5,.81);
      spring(1,1.66*p[0]+.009*sin(1.95*time-1),3.25,.64);
      spring(2,.011*wind+.003*sway+inertia,4.3,.79);
      spring(3,1.31*p[2]+.006*sin(1.73*time+.4),2.96,.71);
      spring(4,.006*wind+inertia,5.5,.75);
      spring(5,.021*wind+.024*sway+inertia*5,7.2,.45);
      spring(6,.009*wind+inertia,5.2,.76);
      spring(7,.013*sway,4.2,.6);
    }
    const u=(time-nextBlink)/length;
    // Quick downward sweep, a brief contact and a gentler release.
    const f=Math.max(0,Math.min(1,u/.32,(1-u)/.56));
    const beat=time*1.36+.14*sin(.7*time);
    const inhale=.84*sin(beat)+.16*sin(2*beat+.35);
    return {breath:inhale, lean:.0048*sin(.88*time)+.0021*sin(1.48*time),
      nod:.012*sin(1.24*time+.56)+.005*sin(.65*time)+.0065*p[10]+.004*p[11],
      turn:1.26*p[10]+.53*sin(time*1.32), gazeX:2.28*p[8],gazeY:1.35*p[9],
      blink:f*f*(3-2*f), hair:p.subarray(0,8)};
  }
  return advance;
}
