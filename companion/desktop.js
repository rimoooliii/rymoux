// Local WKWebView only. The native shell owns window coordinates and gestures.
const player = magePerformance();
let pointer, lastMove = 0, resultUntil = 0;
const view = {x:520, y:674, w:1040, h:1760};
window.addEventListener('mage-status', ({detail}) => {
  player.setStatus(detail);
  resultUntil = detail === 'done' || detail === 'failed' ? performance.now()+4400 : 0;
});
function mageInput(kind, x, y) {
  if (kind === 'drag') return player.drag(x);
  const px = x*view.w, py = (y-.5)*view.h+view.y;
  if (kind === 'move') {
    pointer = [Math.tanh((px-521)/270),Math.tanh((py-141)/450)];
    lastMove = performance.now();
  }
  if (kind === 'tap') {
    if (px>412 && px<665 && py>8 && py<134) player.touch('pet');
    else if (py>279 && py<487 && Math.abs(px-380-(py-390)*.35)<58) player.touch('book');
    else player.touch('tap');
  }
}

async function desktop() {
  const art = new Image();
  art.src = mageArt;
  await art.decode();
  const mage = document.querySelector('#mage');
  const orbit = document.querySelector('#orbit');
  const magic = document.querySelector('#magic');
  const draw = mageRig(mage,art);
  // A WebView2 resize clears all three canvases. Resize together just before painting.
  const native = Boolean(window.__TAURI_INTERNALS__);
  let resizing = true;
  function resize() {
    if (native) {
      // Reuse the same supersampled surface through small wheel steps. No atlas uploads between steps.
      const height = Math.max(896, Math.ceil(innerHeight * devicePixelRatio / 128) * 128);
      const width = Math.round(height * view.w / view.h);
      for (const canvas of [mage, orbit, magic]) {
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
      }
      resizing = false;
      return;
    }
    const scale = Math.min(2,devicePixelRatio);
    for (const canvas of [mage,orbit,magic]) {
      canvas.width = Math.round(innerWidth*scale);
      canvas.height = Math.round(innerHeight*scale);
    }
  }
  resize();
  addEventListener('resize',native ? () => { resizing=true; } : resize);
  let last=0, frame, sleeping=false;
  function loop(now) {
    frame=requestAnimationFrame(loop);
    if (last && now-last < (sleeping?80:32)) return;
    if (native && resizing) resize();
    if (resultUntil && now>=resultUntil) {
      player.setStatus('idle');
      resultUntil=0;
    }
    const pose=player.advance(last?Math.min(.1,(now-last)/1000):0, now-lastMove<3000?pointer:null);
    last=now;
    sleeping=pose.activity==='sleep' && !pose.action;
    dial(orbit,view,pose,true);
    draw(pose,view);
    mageMagic(magic,view,pose);
    if (mage.dataset.activity!==pose.activity) mage.dataset.activity=pose.activity;
    if (mage.dataset.action!==pose.action) mage.dataset.action=pose.action;
  }
  function visibility() {
    cancelAnimationFrame(frame);
    last=0;
    if (!document.hidden) frame=requestAnimationFrame(loop);
  }
  document.addEventListener('visibilitychange',visibility);
  visibility();
}
desktop();
