import { createCanvas, loadImage } from "@napi-rs/canvas";

// Bake the local tangent once. Red retains the height field, green and blue carry
// its oriented unit tangent. No neighbourhood reads or tanh per particle per frame.
export async function flowMap(bytes) {
  const image = await loadImage(bytes), { width, height } = image;
  const canvas = createCanvas(width, height), ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const field = ctx.getImageData(0, 0, width, height), data = field.data;
  const at = (x, y) => data[4 * (Math.min(height-1, Math.max(0,y))*width + Math.min(width-1, Math.max(0,x)))];
  const mean = (x,y) => {
    let sum=0;
    for (let i=-2; i<=2; i++) for (let j=-2; j<=2; j++) sum+=at(x+i,y+j);
    return sum / (25*255);
  };
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
    const u=mean(x,y-4)-mean(x,y+4), v=mean(x+4,y)-mean(x-4,y);
    const direction=Math.tanh(22*(.8*u-.6*v)), dx=.02+direction*u, dy=-.015+direction*v;
    const scale=127.5/Math.hypot(dx,dy), i=4*(y*width+x);
    data[i+1]=127.5+dx*scale;
    data[i+2]=127.5+dy*scale;
  }
  ctx.putImageData(field,0,0);
  return canvas.encodeSync("png");
}
