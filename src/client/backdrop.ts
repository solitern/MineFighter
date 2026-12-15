/** 流动的纯色背景：低分辨率 WebGL 着色器，放大后就是大像素块。不支持 WebGL 时退回 CSS 底色。 */
const BLOCK = 5, FPS = 20;
const FRAG = `
precision highp float;
uniform vec2 size; uniform float time; uniform float heat;
vec3 mixc(vec3 a, vec3 b) { return mix(a, b, heat); }
void main() {
  vec2 p = (gl_FragCoord.xy - .5 * size) / min(size.x, size.y);
  float a = 1.5 * exp(-1.4 * length(p)) + time * .02;
  p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p * 2.1;
  for (float i = 1.; i < 5.; i++) {
    p.x += .62 / i * sin(i * 1.55 * p.y + time * .11 + i);
    p.y += .62 / i * cos(i * 1.35 * p.x - time * .09);
  }
  float v = .5 + .5 * sin(p.x * 1.7 + p.y * 1.2);
  vec3 c = v < .34 ? mixc(vec3(.118,.275,.259), vec3(.306,.133,.169))
         : v < .72 ? mixc(vec3(.141,.325,.302), vec3(.384,.165,.200))
         : v < .93 ? mixc(vec3(.169,.376,.345), vec3(.463,.200,.231))
                   : mixc(vec3(.208,.435,.396), vec3(.549,.247,.271));
  gl_FragColor = vec4(c, 1.);
}`;

/** 0 为平时，1 为急流 */
export const mood = { heat: 0 };

export function startBackdrop(canvas: HTMLCanvasElement): void {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
  if (!gl) return;
  const shader = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { canvas.hidden = true; return; }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.bindAttribLocation(prog, 0, 'p');
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
  const [size, time, heat] = ['size', 'time', 'heat'].map((n) => gl.getUniformLocation(prog, n));
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let last = 0, shown = 0;
  const draw = (now: number) => {
    requestAnimationFrame(draw);
    if (now - last < 1000 / FPS) return;
    last = now;
    const w = Math.ceil(innerWidth / BLOCK), h = Math.ceil(innerHeight / BLOCK);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    shown += (mood.heat - shown) * 0.06;
    gl.uniform2f(size!, w, h); gl.uniform1f(time!, still ? 20 : 20 + now / 1000); gl.uniform1f(heat!, shown);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  requestAnimationFrame(draw);
}
