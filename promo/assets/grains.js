// The mark in a hundred thousand grains (its outlines are those of mark.svg). `burst` 0 is the mark itself; towards 1 the
// grains wheel away like the stars of a galaxy, the inner ones faster, and turn from ink into light where
// the night has reached them (`hole`: its radius in the page's pixels).
const markShape = { paths: ["M44.5,98.97C35.32 98.89 29.91 95.89 40.8 90.3C71.87 74.4 95.46 51.81 110.66 20.16C124.34 -8.3 127.7 -40.06 122.54 -71.07C109.24 -150.99 37.49 -205.6 -40.57 -213.82C-63.86 -216.27 -88.25 -214.6 -111.11 -209.6C-126.58 -206.22 -145.02 -199.82 -159.17 -192.67C-167.89 -188.26 -175.98 -182.92 -184.25 -177.75C-191.82 -173.02 -195.82 -177.47 -189.5 -184C-164.96 -209.35 -136.51 -230.5 -103.97 -244.48C-7.36 -285.97 117.15 -265.62 178.72 -175.22C200.52 -143.23 212.51 -106.35 212.16 -67.5C211.81 -27.18 196.19 13.62 168.98 43.47C137.13 78.4 91.99 99.38 44.5 98.97Z", "M88.93,-77.44C92.44 -69.4 89.36 -64.06 81.9 -71.4C51.68 -101.15 17.32 -117.78 -25.5 -119.95C-56.74 -121.52 -87.24 -114.02 -114.56 -99.05C-177.82 -64.39 -212.98 3.2 -212.47 74.5C-212.19 113.44 -200.93 151.66 -179.97 184.47C-174.96 192.31 -179.52 195.62 -186.03 189.53C-225.71 152.35 -252.41 104 -261.99 50.49C-269.19 10.27 -265.63 -32.66 -248.56 -70.07C-217.77 -137.53 -147.43 -181.91 -73.5 -181.88C-35.71 -181.87 1.62 -170.09 32.11 -147.6C56.34 -129.73 76.83 -105.15 88.93 -77.44Z", "M-38.02,-78.52C-73.63 -57.41 -98.87 -23.39 -108.63 16.86C-131.48 111.04 -69.88 202.18 21.26 227.25C50.11 235.19 80.68 235.07 109.88 229.36C111.66 229.01 113.62 228.31 115.46 228.53C122.08 229.31 117.07 235.01 114.19 236.7C105.28 241.89 95.4 245.67 85.79 249.29C53.84 261.34 20.66 266.9 -13.48 263.81C-86.76 257.19 -149.25 208.49 -171.64 138.14C-182.08 105.34 -183.8 71.8 -175.14 38.36C-166.19 3.81 -146.85 -27.02 -119.68 -50.17C-98.06 -68.59 -69.96 -83.19 -41.56 -87.11C-32 -88.43 -29.22 -83.74 -38.02 -78.52Z", "M246.56,-90.07C264.88 -46.67 269.51 4.31 259.77 50.3C244.6 121.95 194.14 182.89 121.08 199.58C97.43 204.99 73.45 205.7 49.63 200.84C14.39 193.65 -17.07 175.29 -40.94 148.43C-63.5 123.04 -77.84 90.16 -82.01 56.49C-83.11 47.64 -78.73 44.92 -73.58 53.08C-66.01 65.05 -58.01 76.38 -47.97 86.47C-30.88 103.65 -9.89 115.9 12.99 123.51C78.1 145.17 151.83 121.14 195.72 69.23C213.28 48.46 225.9 24.1 233.59 -1.91C236.1 -10.38 238.5 -18.91 239.74 -27.67C242.61 -47.85 241.55 -67.4 239.05 -87.51C237.86 -97.1 242.8 -98.98 246.56 -90.07Z"], dot: [-0.2, -0.47, 40.20] };
function openGrains(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, premultipliedAlpha: true }), count = 110000, side = 560;
  const drawing = Object.assign(document.createElement("canvas"), { width: side, height: side }).getContext("2d", { willReadFrequently: true });
  drawing.translate(side / 2, side / 2);
  for (const path of markShape.paths) drawing.fill(new Path2D(path));
  drawing.beginPath(); drawing.arc(...markShape.dot, 0, 7); drawing.fill();
  const inked = drawing.getImageData(0, 0, side, side).data, places = [];
  for (let at = 0; at < side * side; at++) if (inked[at * 4 + 3] > 127) places.push(at);
  const grains = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    // Evenly through the ink, each a little off its place.
    const at = places[Math.floor((i + Math.random()) * places.length / count)];
    grains.set([(at % side + Math.random()) / side * 2 - 1, 1 - (Math.floor(at / side) + Math.random()) / side * 2, Math.random(), Math.random()], i * 4);
  }
  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, `#version 300 es
in vec4 grain; uniform vec2 window_; uniform float size, turn, burst, scale, time, hole; out vec4 tint; out float lit;
void main() {
  float r = length(grain.xy), a = atan(grain.y, grain.x), b = burst;
  a += turn - b * b * (2.6 / (0.22 + r)) * (0.85 + 0.3 * grain.z);
  float far = r * (1.0 + 0.35 * b) + pow(b, 1.7) * (0.35 + 2.6 * grain.z * grain.z + 0.7 * r);
  vec2 p = far * vec2(cos(a), sin(a));
  p += b * 0.05 * vec2(sin(grain.w * 40.0 + time * 1.3 + p.y * 5.0), cos(grain.z * 40.0 + time * 1.1 + p.x * 5.0));
  p.y *= 1.0 - 0.16 * b;
  gl_Position = vec4(p * size / window_, 0, 1);
  float near = pow(grain.w, 9.0);
  gl_PointSize = scale * mix(size / scale * 0.0062, 0.9 + 2.2 * near, smoothstep(0.0, 0.35, b));
  vec3 ink = vec3(0.290, 0.125, 0.153), light = grain.z < 0.55 ? mix(vec3(0.93, 0.45, 0.22), vec3(1.0, 0.80, 0.56), grain.w) : mix(vec3(0.46, 0.66, 0.95), vec3(0.95, 0.93, 0.98), grain.w);
  lit = smoothstep(18.0 * scale, -18.0 * scale, length(p) * size * 0.5 - hole);
  tint = vec4(mix(ink, light, lit), (1.0 - smoothstep(0.62, 1.0, b)) * mix(1.0, 0.42 + 0.58 * near, lit));
}`], [gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec4 tint; in float lit; out vec4 color;
void main() { float a = tint.a * smoothstep(0.5, 0.36, length(gl_PointCoord - 0.5)); color = vec4(tint.rgb * a, a * (1.0 - 0.85 * lit)); }`]]) {
    const shader = gl.createShader(kind); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, grains, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(gl.getAttribLocation(program, "grain"), 4, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const at = Object.fromEntries(["window_", "size", "turn", "burst", "scale", "time", "hole"].map((name) => [name, gl.getUniformLocation(program, name)]));
  /** `size`: the mark's width in the page's pixels; `turn` in radians, clockwise as in the page; `rise`: how far above the middle. */
  return (width, height, size, turn, burst, time, hole, rise = 0) => {
    const scale = Math.min(devicePixelRatio, 2), across = Math.round(width * scale), high = Math.round(height * scale);
    if (canvas.width !== across || canvas.height !== high) { canvas.width = across; canvas.height = high; }
    gl.viewport(0, Math.round(rise * scale), across, high);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(at.window_, across, high); gl.uniform1f(at.size, size * scale); gl.uniform1f(at.turn, -turn); gl.uniform1f(at.burst, burst); gl.uniform1f(at.scale, scale); gl.uniform1f(at.time, time); gl.uniform1f(at.hole, hole * scale);
    gl.drawArrays(gl.POINTS, 0, count);
  };
}
