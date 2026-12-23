// Build the texture atlas once. Original pixel space is also the skeleton's bind pose.
function mageLayers(image) {
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 1536;
  const g = atlas.getContext('2d');
  g.drawImage(image,0,0);
  const layers = [];
  function split(name, rect, to, curve) {
    const [x,y,w,h] = rect;
    const shape = new Path2D(curve);
    g.save();
    g.translate(to[0]-x,to[1]-y);
    g.beginPath(); g.rect(x,y,w,h); g.clip();
    g.fillStyle = g.strokeStyle = 'white';
    g.lineWidth = 5; g.lineJoin = 'round';
    g.fill(shape); g.stroke(shape);
    g.globalCompositeOperation = 'source-in';
    g.drawImage(image,0,0);
    g.restore();
    g.save();
    g.globalCompositeOperation = 'destination-out';
    g.fill(shape); g.restore();
    layers.push({name,rect,to});
  }
  // Leave an overlap behind the opaque sleeve, so the shoulder can turn.
  split('west',[120,400,288,420],[1040,8],
    'M130 410H310L320 451Q318 470 333 487L331 492Q334 504 350 516L370 537L390 534L358 616L341 650L321 683L300 720L278 744L247 810H130Z');
  split('east',[630,240,260,580],[1040,450],
    'M642 247L651 262Q675 352 696 426Q689 436 671 440Q675 465 692 496Q687 510 670 521Q665 532 680 591L693 640L702 671L721 680L711 698L731 729L754 770L766 795L784 810H885V247Z');
  layers.push({name:'body',rect:[0,0,1024,1536],to:[0,0]});
  // Front lock above the embroidered cape. Extend the fabrics underneath its
  // moving edges from the neighbouring texels on the corresponding side.
  const lock = [[193,577,593],[215,574,591],[245,570,587],[282,565,584],
    [312,562,581],[350,560,578],[377,559,576],[402,557,576],[428,556,576],
    [449,555,574],[474,552,571],[495,552,570],[511,553,570],[525,556,573]];
  const points = [...lock.map(([y,x])=>[x,y]), ...lock.map(([y,,x])=>[x,y]).reverse()];
  g.save();
  g.translate(1040-530,1050-180);
  g.clip(new Path2D('M'+points.join('L')+'Z'));
  g.drawImage(image,0,0);
  g.restore();
  for(let i=1;i<lock.length;i++){
    const [a,l,r]=lock[i-1], [b,L,R]=lock[i];
    for(let y=a;y<b;y++){
      const u=(y-a)/(b-a);
      const x=Math.ceil(l+(L-l)*u)+1, end=Math.floor(r+(R-r)*u)-1;
      const mid=Math.round((x+end)/2);
      g.drawImage(image,x-5,y,1,1,x,y,mid-x,1);
      g.drawImage(image,end+4,y,1,1,mid,y,end-mid,1);
    }
  }
  layers.push({name:'lock',rect:[530,180,84,360],to:[1040,1050]});
  return {atlas,layers};
}

function mageRig(canvas, image) {
  const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false});
  const {atlas,layers}=mageLayers(image);
  const eyes=mageEyes(image);
  const program=gl.createProgram();
  function shader(type,code){
    const s=gl.createShader(type);
    gl.shaderSource(s,code); gl.compileShader(s);
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(program,s);
  }
  shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec4 vertex;
    layout(location=1) in vec4 spine;
    layout(location=2) in vec4 arms;
    layout(location=3) in vec4 locks;
    layout(location=4) in vec4 ornaments;
    uniform mat3 bone[16];
    uniform vec4 camera;
    out vec2 uv;
    void main(){
      vec2 p=vertex.xy;
      mat4 weight=mat4(spine,arms,locks,ornaments);
      for(int j=0;j<16;j++){
        p += weight[j/4][j%4]*(bone[j]*vec3(vertex.xy,1.)).xy;
      }
      gl_Position=vec4((p-camera.xy)*camera.zw,0.,1.);
      uv=vertex.zw;
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec2 uv;
    out vec4 color;
    uniform sampler2D art, eyes;
    uniform bool animated;
    uniform vec3 expression;
    float oval(vec2 p, vec2 r) {
      vec2 d=p/r;
      return 1.-smoothstep(0.,1.,dot(d,d));
    }
    float wash(vec2 p, vec2 radius) {
      vec2 q=p/radius;
      return exp(-dot(q,q));
    }
    vec3 expressionPaint(vec3 original) {
      // The chin and lips are tilted in the painting. Draw in that local frame.
      vec2 lip=uv-vec2(529.,179.95);
      lip.y+=.183*lip.x;
      float smile=expression.x;
      if(abs(lip.x)<13. && abs(lip.y)<6. && smile!=0.){
        float u=lip.x/(7.7+1.9*smile);
        float dy=lip.y-(.95*smile-(.34+2.95*smile)*u*u+.14*u);
        float edge=1.-smoothstep(.82,1.07,abs(u));
        float ink=.46-.29*exp(-11.*u*u)+.16*exp(-40.*(u+.72)*(u+.72));
        // Sample the unpainted skin just above and below the lip line.
        vec2 axis=vec2(uv.x,uv.y-lip.y);
        vec3 skin=mix(textureLod(art,(axis-vec2(0.,4.))/1536.,0.).rgb,
                      textureLod(art,(axis+vec2(0.,4.))/1536.,0.).rgb,.5+.1*lip.y);
        vec3 paint=mix(skin,vec3(.41,.19,.20),ink*edge*exp(-dy*dy/.64));
        paint+=vec3(.018,.032,.032)*wash(vec2(lip.x-1.,dy-1.85),vec2(3.4,.68));
        float mask=(1.-smoothstep(10.,12.,abs(lip.x)))*(1.-smoothstep(2.5,3.7,abs(lip.y)));
        original=mix(original,paint,mask*smoothstep(0.,.5,abs(smile)));
      }
      // Translucent washes follow the cheekbones. Keep hair, lashes and the
      // nose highlight visible through the original shading.
      vec2 cheek=uv-vec2(521.,155.);
      cheek.y+=.305*cheek.x;
      float blush=.73*wash(cheek-vec2(-24.,1.),vec2(15.,7.7))
                 +.82*wash(cheek-vec2(28.,2.),vec2(17.,7.4))
                 +.22*wash(cheek-vec2(0.,3.),vec2(31.,6.));
      float tint=expression.y*blush*smoothstep(.64,.90,original.g);
      return original*(1.-vec3(.006,.135,.102)*tint);
    }
    // Catmull-Rom in nine bilinear taps. The textures are already at the
    // display scale, so this stays sharp when breathing moves the mesh by
    // fractions of a pixel, and is exact on texel centres.
    vec4 sharp(sampler2D image, vec2 at){
      vec2 size=vec2(textureSize(image,0)), p=at*size;
      vec2 t1=floor(p-.5)+.5, f=p-t1;
      vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f);
      vec2 w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f);
      vec2 w12=w1+w2;
      vec2 a=(t1-1.)/size, b=(t1+w2/w12)/size, c=(t1+2.)/size;
      vec4 r=(textureLod(image,vec2(a.x,a.y),0.)*w0.x+textureLod(image,vec2(b.x,a.y),0.)*w12.x+textureLod(image,vec2(c.x,a.y),0.)*w3.x)*w0.y
            +(textureLod(image,vec2(a.x,b.y),0.)*w0.x+textureLod(image,vec2(b.x,b.y),0.)*w12.x+textureLod(image,vec2(c.x,b.y),0.)*w3.x)*w12.y
            +(textureLod(image,vec2(a.x,c.y),0.)*w0.x+textureLod(image,vec2(b.x,c.y),0.)*w12.x+textureLod(image,vec2(c.x,c.y),0.)*w3.x)*w3.y;
      r=clamp(r,0.,1.);
      return vec4(min(r.rgb,r.a),r.a);
    }
    void main(){
      vec2 texel=uv;
      float brow=oval(uv-vec2(487,126),vec2(8,8))+oval(uv-vec2(543,111),vec2(14,7));
      texel.y+=expression.z*2.7*brow;
      vec2 f=(texel-vec2(456,106))/vec2(128,64);
      color=sharp(art,texel/1536.);
      vec4 detail=sharp(eyes,f);
      vec2 feather=smoothstep(vec2(.035),vec2(.105),min(f,1.-f));
      if(animated) color=mix(color,detail,feather.x*feather.y);
      if(uv.x>470. && uv.x<580. && uv.y>124. && uv.y<195.)
        color.rgb=expressionPaint(color.rgb);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const uniform=name=>gl.getUniformLocation(program,name);
  const bone=uniform('bone'),camera=uniform('camera'),animated=uniform('animated');
  const expression=uniform('expression');
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
  const target=gl.TEXTURE_2D;
  // Mipmaps kept only about two thirds of the detail at desktop sizes.
  // Resample each texture to the display scale with the browser's
  // high-quality filter and sample it close to one texel per pixel.
  function texture(index,name){
    const canvas=document.createElement('canvas');
    gl.activeTexture(gl.TEXTURE0+index);
    gl.bindTexture(target,gl.createTexture());
    gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.uniform1i(uniform(name),index);
    return (src,w=src.width,h=src.height)=>{
      if(w<src.width){
        canvas.width=w; canvas.height=h;
        const g=canvas.getContext('2d');
        g.imageSmoothingQuality='high';
        g.drawImage(src,0,0,w,h);
        src=canvas;
      }
      gl.activeTexture(gl.TEXTURE0+index);
      gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
    };
  }
  const artTexture=texture(0,'art'), eyeTexture=texture(1,'eyes');
  let scale=0, source=atlas;
  // WebKit filters images, not canvases, with its high-quality resampler.
  const copy=new Image();
  copy.src=atlas.toDataURL();
  const ready=copy.decode().then(()=>{source=copy; scale=0;});

  const vertices=[], indices=[];
  function ramp(a,b,v){
    const u=Math.max(0,Math.min(1,(v-a)/(b-a)));
    return u*u*(3-2*u);
  }
  const bell=(x,y,rx,ry)=>ramp(1,0,(x/rx)**2+(y/ry)**2);
  // Weights for spine, upper chest, neck, arms, 3 hair chains and ornaments.
  function skin(x,y,name){
    const head=ramp(287,189,y);
    const book=ramp(1,.29,((x-371)/165)**2+((y-387)/200)**2);
    const west=name==='west', east=name==='east';
    const root=ramp(990,430,y);
    const chest=ramp(540,300,y)*(1-head);
    const front=bell(x-566,y-519,43,63);
    const a=west?ramp(365,554,480-x+y*.55)*ramp(0,95,690-x-.54*y):0;
    const b=east?ramp(254,490,y)*ramp(0,73,x-Math.max(698,355+.53*y)):0;
    const tailL=west?ramp(535,795,y):0, tailR=east?ramp(413,800,y):0;
    const arm=bell(x-656,y-600,111,350);
    const lock=name==='lock'?ramp(196,430,y):0;
    return [root,chest*(1-book*.8),head,book,arm,
      a*(1-tailL),a*tailL,b*(1-tailR),b*tailR,
      lock*(1-ramp(452,518,y)),front,
      bell(x-639,y-204,17,48),bell(x-592,y-184,9,26),
      bell(x-446,y-260,47,112),bell(x-511,y-622,35,94),
      ramp(814,1190,y)*ramp(1360,1130,y)*ramp(86,410,Math.abs(x-512))];
  }
  for(const {name,rect:[x,y,w,h],to:[u,v]} of layers){
    const step=name==='lock'?3:6;
    const cols=Math.ceil(w/step),rows=Math.ceil(h/step);
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++){
      const dx=i*w/cols, dy=j*h/rows;
      const k=vertices.length/20;
      vertices.push(x+dx,y+dy,u+dx,v+dy,...skin(x+dx,y+dy,name));
      if(i&&j) indices.push(k-cols-2,k-cols-1,k,k-cols-2,k,k-1);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  for(let n=0;n<5;n++){
    gl.enableVertexAttribArray(n);
    gl.vertexAttribPointer(n,4,gl.FLOAT,false,80,n*16);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(indices),gl.STATIC_DRAW);
  const joint=new Float32Array(16*9);
  // Differential affine transforms, relative to each joint's rest pivot.
  function pose(id,x,y,angle,tx=0,ty=0,sx=1,sy=1){
    const c=Math.cos(angle),s=Math.sin(angle);
    const a=c*sx-1,b=s*sx,d=-s*sy,e=c*sy-1;
    joint.set([a,b,0,d,e,0,tx-a*x-d*y,ty-b*x-e*y,0],id*9);
  }
  function draw(state,view){
    const {breath,lean,nod,turn,gazeX,gazeY,blink,hair}=state;
    pose(0,510,625,lean,-.8*breath,-3.2*breath);
    pose(1,516,447,0,0,-.64*breath,1+.006*breath,1+.006*breath);
    const {dip=0,hold=0,smile=0,blush=0,brow=0}=state;
    pose(2,521,203,nod,turn,dip-.45*breath,1,1-.003*dip);
    pose(3,367,453,-.007*breath+.027*hold,6*hold,.83*breath-7*hold);
    pose(4,635,326,-.006*breath,0,1.5*breath);
    pose(5,362,449,hair[0]);
    pose(6,339,480,hair[1],0,-1.2*breath);
    pose(7,641,249,hair[2]);
    pose(8,665,301,hair[3],0,-1.1*breath);
    pose(9,582,195,hair[4]);
    pose(10,572,304,hair[4]*1.25);
    pose(11,630,156,hair[5]);
    pose(12,591,154,hair[5]*.89);
    pose(13,467,145,hair[6]);
    pose(14,511,512,hair[7]);
    pose(15,518,780,hair[7]*.24);
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform4f(camera,view.x,view.y,2/view.w,-2/view.h);
    gl.uniformMatrix3fv(bone,false,joint);
    gl.uniform3f(expression,smile,blush,brow);
    gl.uniform1i(animated,!!(blink||gazeX||gazeY));
    const next=Math.max(canvas.width/view.w,canvas.height/view.h);
    const eyeScale=Math.min(3,Math.max(1,Math.round(64*next))/64);
    if(next!==scale){
      scale=next;
      const size=Math.round(1536*Math.min(1,scale));
      artTexture(source,size,size);
      eyeTexture(eyes(gazeX,gazeY,blink,eyeScale));
    }else if(blink||gazeX||gazeY) eyeTexture(eyes(gazeX,gazeY,blink,eyeScale));
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_INT,0);
  }
  draw.ready=ready;
  return draw;
}
