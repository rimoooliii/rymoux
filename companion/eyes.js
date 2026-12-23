// Curves are in the original 1024 × 1536 illustration's coordinates.
// Curves advance from screen left to right, even for the far eye.
function mageEyes(art) {
  const eyes = [
    {
      iris: [494.4, 149.3, 8.7, 7.8],
      rim: [478.6, 151, 484, 145.8, 500, 143, 507.5, 148.4],
      lid: [478.2, 144.2, 485, 139.4, 501, 138.7, 507.8, 148.4],
      lower: [478.6, 151, 484.5, 162, 501.5, 158.5, 507.5, 148.4],
      shut: [480.8, 150, 487.5, 153.35, 498.8, 151.65, 506.7, 146.55],
      lash: [480.8, 147.95, 488.2, 149.48, 498.1, 149.96, 506.7, 146.55],
      patch: 'M478 143 Q486 138 497 139 Q504 142 508 148 Q508 155 494 158 Q480 161 478 151Z',
      tip: [474.5, 143, 476.45, 145.7], shadow: '#f3d3cd', light: '#f7e3e3'
    },
    {
      iris: [551.6, 130.1, 9.6, 9.1],
      rim: [531.6, 135.7, 540, 127.8, 556, 124, 567.5, 126.2],
      lid: [531.6, 135.7, 541.5, 121, 555, 119.1, 568.6, 120],
      lower: [531.6, 135.7, 546, 145.5, 564.2, 139.2, 567.5, 126.2],
      shut: [533.5, 135.1, 544, 139.25, 557.7, 135.55, 565.7, 128.1],
      lash: [533.5, 135.1, 544, 137.48, 556.5, 131.02, 565.7, 126.22],
      patch: 'M531 134 Q545 117 561 119 L567.4 120 L566 131 Q563 141 550 140.5 Q538 141 531 135Z',
      tip: [574.4, 118.4, 569.6, 123.15], shadow: '#efd0cd', light: '#f9e7e5'
    }
  ];
  const canvas = document.createElement('canvas');
  const g = canvas.getContext('2d');
  const open = document.createElement('canvas');
  const base = open.getContext('2d');
  // Paint at the display scale, so lids and lashes are not resampled again.
  let scale = 0;
  function resize(next) {
    scale = next;
    canvas.width = open.width = 128*scale;
    canvas.height = open.height = 64*scale;
    g.setTransform(scale, 0, 0, scale, -456*scale, -106*scale);
    g.imageSmoothingQuality = 'high';
  }
  const mix = (a,b,t) => a.map((v,i) => v + t*(b[i]-v));
  const reverse = a => [a[4],a[5],a[2],a[3],a[0],a[1]];
  function paint(e, dx, dy, blink) {
    const [x,y,rx,ry] = e.iris;
    const left = x < 520;
    const top = mix(e.rim,e.shut,blink);
    const bottom = mix(e.lower,e.shut,blink);
    const ink = mix(e.lid,e.lash,blink);
    // Paint only the skin revealed as the lid travels, under the original fringe.
    if (blink > 0) {
      g.save();
      // Both outer lash tips cross copper hair in the source. Carry the
      // neighbouring fringe across their old location before drawing the lid.
      g.save();
      if(left){
        g.clip(new Path2D('M473 145 L479 142.4 L478 154 L474 151Z'));
        g.drawImage(art,472,131,9,13,472,142,9,13);
      }else{
        g.clip(new Path2D('M566.6 119.6 L576 117 L574 125 L566.1 129Z'));
        g.drawImage(art,565,127,12,13,566,117,12,13);
      }
      g.restore();
      const patch=new Path2D(e.patch);
      const color = g.createLinearGradient(x-3, y-10, x+2, y+7);
      color.addColorStop(0,e.shadow);
      color.addColorStop(.48,left?'#f3d7d6':'#f9dfdd');
      color.addColorStop(1,e.light);
      g.fillStyle=g.strokeStyle=color;
      g.lineJoin='round';
      for (const width of [5,4,3,2,1]) {
        g.lineWidth=width;
        g.globalAlpha=(6-width)*.1;
        g.stroke(patch);
      }
      g.globalAlpha=1;
      g.fill(patch);
      g.restore();
    }
    // Iris, pupil and glint share a local orbit. Eyelids occlude, never scale, them.
    g.save();
    g.beginPath();
    g.moveTo(top[0],top[1]); g.bezierCurveTo(...top.slice(2));
    g.bezierCurveTo(...reverse(bottom)); g.closePath(); g.clip();
    g.drawImage(art, x-24,y-16,48,32,x-24,y-16,48,32);
    const gaze = Math.min(1, Math.hypot(dx,dy)*2);
    if (gaze > 0) {
      g.globalAlpha = gaze;
      const white = g.createLinearGradient(x,y-6,x+2,y+7);
      white.addColorStop(0,'#c69f9f'); white.addColorStop(.65,'#fff6f4'); white.addColorStop(1,'#fff');
      g.fillStyle = white;
      g.beginPath(); g.ellipse(x,y,rx+1,ry+.5,0,0,Math.PI*2);
      g.ellipse(x+dx,y+dy,rx,ry,-.21,0,Math.PI*2);
      g.fill('evenodd');
      g.beginPath(); g.ellipse(x+dx,y+dy,rx,ry,-.21,0,Math.PI*2); g.clip();
      g.drawImage(art,x-14,y-13,28,26,x-14+dx,y-13+dy,28,26);
    }
    g.restore();
    if (blink === 0) return;
    g.save();
    const t = mix(e.tip.slice(0,2),e.tip.slice(2),blink);
    const i = left ? 0 : 6;
    const lash=g.createLinearGradient(x-10,y-3,x+10,y);
    lash.addColorStop(0,left?'#30171a':'#855048');
    lash.addColorStop(.5,'#48232a');
    lash.addColorStop(1,left?'#804c46':'#34161b');
    g.fillStyle=lash;
    g.beginPath(); g.moveTo(top[0],top[1]); g.bezierCurveTo(...top.slice(2));
    if (!left) {
      g.quadraticCurveTo(top[i]+2.2,top[i+1]-1.6,...t);
      g.quadraticCurveTo(ink[i]+2,ink[i+1]-.8,ink[i],ink[i+1]);
    }
    g.bezierCurveTo(...reverse(ink));
    if (left) {
      g.quadraticCurveTo(ink[i]-2.8,ink[i+1]-.6,...t);
      g.quadraticCurveTo(top[i]-2.5,top[i+1]-1.3,top[i],top[i+1]);
    }
    g.closePath(); g.fill();
    const edge=top[i], at=top[i+1], side=left?-1:1;
    g.beginPath();
    g.moveTo(edge-side*3,at+.4);
    g.quadraticCurveTo(edge+side*.4,at+.6,edge+side*4,at-1.4);
    g.quadraticCurveTo(edge+side*.65,at-.45,edge-side*2.4,at-.85);
    g.fill();
    g.lineWidth=.52;
    g.strokeStyle='#32171b';
    g.beginPath();
    g.moveTo(edge-side*3,at+.4);
    g.quadraticCurveTo(edge-side*1.5,at+1.2,edge+side*.7,at+1.22);
    g.stroke();
    g.strokeStyle = '#482327'; g.lineWidth = .66; g.lineCap = 'round';
    g.beginPath(); g.moveTo(bottom[0],bottom[1]); g.bezierCurveTo(...bottom.slice(2));
    g.globalAlpha *= (1-blink)*.48; g.stroke();
    // Fold above the lash, aligned with the skull, separate from the free edge.
    g.globalAlpha = blink*.22;
    g.strokeStyle = '#a46760'; g.lineWidth = .82;
    g.stroke(new Path2D(left ? 'M480 145 Q491 139 502 144':'M535 130 Q547 120 563 121'));
    g.restore();
  }
  // The scale keeps the 128 × 64 window on whole pixels.
  return (dx,dy,blink,next=3) => {
    if (next !== scale) resize(next);
    // Fade the whole painted lid together. Fading the skin and ink separately
    // can erase both lashes during the last fraction of reopening.
    const fading = blink>0 && blink<.2;
    if(fading){
      g.drawImage(art,456,106,128,64,456,106,128,64);
      for(const e of eyes) paint(e,dx,dy,0);
      base.drawImage(canvas,0,0);
    }
    g.drawImage(art,456,106,128,64,456,106,128,64);
    for (const e of eyes) paint(e,dx,dy,blink);
    if(fading){
      g.globalAlpha=1-blink*5;
      g.drawImage(open,456,106,128,64);
      g.globalAlpha=1;
    }
    return canvas;
  };
}
