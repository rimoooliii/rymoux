import assert from "node:assert/strict";
import { webkit } from "playwright";

const browser = await webkit.launch();
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(new URL("index.html", import.meta.url).href);
  await page.waitForFunction(() => document.querySelector("#mage").width === innerWidth);
  await page.click("#pause");

  const result = await page.evaluate(async () => {
    const image = new Image();
    image.src = mageArt;
    await image.decode();
    const canvas = document.createElement("canvas");
    const copy = document.createElement("canvas");
    const w = canvas.width = copy.width = 1024;
    const h = canvas.height = copy.height = 1536;
    const ctx = copy.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const source = ctx.getImageData(0, 0, w, h).data;
    const render = mageRig(canvas, image);
    const motion = mageMotion();
    const zero = { ...motion(0), nod: 0, breath: 0, turn: 0, hair: Array(8).fill(0) };
    const pixels = (state) => {
      render(state, { x: w / 2, y: h / 2, w, h });
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, w, h).data;
    };
    const rest = pixels(zero);
    const closed = pixels({ ...zero, blink: 1 });
    const follow = pixels({ ...zero, gazeX: 2, gazeY: 1 });
    let visible = 0, different = 0, left = 0, right = 0, iris = 0;
    for (let k = 0; k < source.length; k += 4) {
      if (!source[k + 3] && !rest[k + 3]) continue;
      visible++;
      if ([0, 1, 2, 3].some(i => Math.abs(source[k+i] - rest[k+i]) > 9)) different++;
      const x = (k / 4) % w, y = Math.floor(k / (4 * w));
      if (x < 470 || x > 576 || y < 113 || y > 162) continue;
      if (Math.abs(closed[k] - rest[k]) > 40) x < 520 ? left++ : right++;
      if (Math.abs(follow[k] - rest[k]) > 40) iris++;
    }
    const state = motion(1.76, [1, -1]);
    const during = Array.from(state.hair);
    const after = motion(0.6, [-1, 1]);
    return { visible, different, left, right, iris,
      blink: state.blink, open: after.blink, dx: state.gazeX - after.gazeX,
      swing: Math.abs(during[1] - after.hair[1]) };
  });
  console.log(result);
  assert(result.visible > 700000 && result.different / result.visible < 0.002);
  assert(result.left > 100 && result.right > 100 && result.iris > 40);
  assert(result.blink > .98 && result.open === 0 && result.dx > 3 && result.swing > .001);
  for (const mode of ["full", "face", "half"]) {
    await page.click('[data-camera="' + mode + '"]');
    assert.equal(await page.locator('[data-camera][aria-pressed="true"]').getAttribute("data-camera"), mode);
  }
  await page.click("#compare");
  assert(await page.locator("#mage").isHidden());
  await page.click("#compare");
  assert(await page.locator("#mage").isVisible());
  await page.click("#pause");
  assert.equal(await page.locator("#pause").textContent(), "暂停");
  const transitions = await page.evaluate(async () => {
    const img = new Image();
    img.src = mageArt;
    await img.decode();
    const eyes = mageEyes(img);
    const lashes = [0, 1e-6, .08].map(blink => {
      const ctx = eyes(-2, -.2, blink).getContext("2d");
      const rgba = ctx.getImageData(69, 36, 264, 135).data;
      let count = 0;
      for(let k=0; k<rgba.length; k+=4) if(rgba[k]<85) count++;
      return count;
    });
    const player = magePerformance();
    const after = seconds => {
      let s;
      for(let i=0;i<seconds*60;i++) s=player.advance(1/60);
      return s;
    };
    const sleep = after(91);
    player.setStatus("working");
    const work = after(1);
    player.touch("pet");
    const happy = after(.5);
    player.setStatus("waiting");
    const back = after(2.2);
    const dragged = magePerformance(), still = magePerformance();
    dragged.drag(900);
    const difference = dt => Math.abs(dragged.advance(dt).hair[1]-still.advance(dt).hair[1]);
    return { lashes, sleep: sleep.blink, hold: work.hold, eyes: happy.blink,
      returned: back.activity === "waiting" && !back.action && back.brow>.9,
      lag: difference(.12), settled: difference(1.3) };
  });
  console.log(transitions);
  const [open, near, partial] = transitions.lashes;
  assert(near > open*.95 && partial > open*.8);
  assert(transitions.sleep>.99 && transitions.hold>.7 && transitions.eyes>.98);
  assert(transitions.returned && transitions.lag > .004 && transitions.settled < .001);

  const dialCheck = await page.evaluate(() => {
    const player=magePerformance();
    player.setStatus('working');
    const first=player.advance(.1).angle;
    const last=player.advance(1.5).angle;
    const fast=player.advance(.1).angle-last;
    player.setStatus('failed');
    const stop=player.advance(.5).angle;
    const stopped=player.advance(1).angle;
    player.setStatus('waiting');
    const c=document.createElement('canvas');
    c.width=c.height=400;
    const view={x:520,y:263,w:850,h:850};
    const s=player.advance(2);
    function light(time){
      dial(c,view,{...s,time});
      const bytes=c.getContext('2d').getImageData(0,0,400,400).data;
      let alpha=0;
      for(let i=3;i<bytes.length;i+=4) alpha+=bytes[i];
      return alpha;
    }
    return {first,fast,stop,stopped,dim:light(0),bright:light(Math.PI/2.56)};
  });
  console.log(dialCheck);
  assert(dialCheck.first>0 && dialCheck.fast>dialCheck.first);
  assert.equal(dialCheck.stop,dialCheck.stopped);
  assert(dialCheck.bright>dialCheck.dim);

  // Desktop size on a Retina display: as sharp as WebKit's own high-quality
  // downscale of the original, and no fill behind the dial or under the feet.
  const desktop = await page.evaluate(async () => {
    const img = new Image();
    img.src = mageArt;
    await img.decode();
    const view = {x:520, y:674, w:1040, h:1760}, cw = 468, ch = 792;
    const canvas = document.createElement("canvas");
    canvas.width = cw; canvas.height = ch;
    const draw = mageRig(canvas, img), motion = mageMotion();
    const rest = {...motion(0), nod:0, breath:0, turn:0, hair:Array(8).fill(0), blink:0, gazeX:0, gazeY:0};
    await draw.ready;
    draw(rest, view);
    const ref = document.createElement("canvas");
    ref.width = cw; ref.height = ch;
    const r = ref.getContext("2d");
    r.imageSmoothingQuality = "high";
    r.drawImage(img, (view.w/2-view.x)*cw/view.w, (view.h/2-view.y)*ch/view.h, 1024*cw/view.w, 1536*ch/view.h);
    const mask = r.getImageData(0, 0, cw, ch).data;
    const flat = source => {
      const c = document.createElement("canvas");
      c.width = cw; c.height = ch;
      const g = c.getContext("2d", {willReadFrequently:true});
      g.fillStyle = "#fff"; g.fillRect(0, 0, cw, ch); g.drawImage(source, 0, 0);
      return g.getImageData(0, 0, cw, ch).data;
    };
    const a = flat(canvas), b = flat(ref);
    const lum = (d,k) => .299*d[k]+.587*d[k+1]+.114*d[k+2];
    const edge = (d,k) => Math.abs(4*lum(d,k)-lum(d,k-4)-lum(d,k+4)-lum(d,k-4*cw)-lum(d,k+4*cw));
    let n = 0, mine = 0, theirs = 0, error = 0;
    for (let y = 1; y < ch-1; y++) for (let x = 1; x < cw-1; x++) {
      const k = (y*cw+x)*4;
      if (mask[k+3] < 250) continue;
      n++; mine += edge(a,k); theirs += edge(b,k); error += (lum(a,k)-lum(b,k))**2;
    }
    const orbit = document.createElement("canvas");
    orbit.width = cw; orbit.height = ch;
    dial(orbit, view, magePerformance().advance(1), true);
    const at = (x, y) => orbit.getContext("2d").getImageData(Math.round((x-view.x)*cw/view.w+cw/2), Math.round((y-view.y)*ch/view.h+ch/2), 1, 1).data[3];
    return {detail: mine/theirs, psnr: 10*Math.log10(65025*n/error),
      empty: [at(520,263), at(420,263), at(620,300), at(520,170), at(765,1500), at(260,1500), at(505,1500)]};
  });
  console.log(desktop);
  assert(desktop.detail > .9 && desktop.detail < 1.15 && desktop.psnr > 33);
  assert.deepEqual(desktop.empty, [0,0,0,0,0,0,0]);

  const waitFor = (key,value) => page.waitForFunction(
    ([k,v]) => document.querySelector('#mage').dataset[k]===v, [key,value], {timeout:4500});
  await page.setViewportSize({width:1280,height:810});
  for (const status of ["thinking","working","waiting","done","failed","sleep","idle"]) {
    await page.click('[data-status="' + status + '"]');
    await waitFor("activity",status);
  }
  await page.mouse.click(641,100);
  await waitFor("action","pet");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("mage-status",{detail:"waiting"})));
  await waitFor("activity","waiting");
  await waitFor("action","");
  await page.mouse.click(514,350);
  await waitFor("action","book");
  await page.mouse.click(630,266,{clickCount:3});
  await waitFor("action","pout");
  await waitFor("action","");
  await page.mouse.move(640,400);
  await page.mouse.down();
  await page.mouse.move(828,400,{steps:10});
  await page.mouse.up();
  await page.mouse.click(828,100);
  await waitFor("action","pet");
  await page.mouse.dblclick(1100,128);
  await waitFor("action","");
  await page.mouse.click(640,100);
  await waitFor("action","pet");
  await page.click('#pause');
  await page.click('#in');
  assert.equal(await page.locator('#reset').innerText(),'120%');
  await page.click('#out');
  assert.equal(await page.locator('#reset').innerText(),'100%');
  await page.mouse.move(514,350);
  await page.mouse.wheel(0,-250);
  await page.waitForFunction(()=>document.querySelector('#reset').textContent==='149%');
  await page.mouse.move(1070,100);
  await page.mouse.down();
  await page.mouse.move(1190,180,{steps:4});
  await page.mouse.up();
  await page.click('#pause');
  await waitFor("action","");
  await page.mouse.click(634,430);
  await waitFor("action","book");
  await page.click('#reset');
  assert.equal(await page.locator('#reset').innerText(),'100%');
  await page.setViewportSize({width:390,height:800});
  await page.selectOption('select','cycle');
  await waitFor("activity","done");
  await page.selectOption('select','idle');
  await waitFor("activity","idle");
  assert.deepEqual(errors, []);
  console.log("WebKit preview passed");
} finally {
  await browser.close();
}
