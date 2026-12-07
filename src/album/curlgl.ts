// WebGL drawing of a page turn: the pages lying under the turning sheet, and the sheet itself as a
// fine mesh bent in the vertex shader by the cylinder model of curl.ts. Everything is in CSS pixels
// of the canvas; the sheet's own coordinates run from its spine (x = 0) and its top (y = 0).
import {CURL, type Curl} from './curl.ts';

export interface Face { tex: WebGLTexture; u0: number; u1: number }
export interface TurnFrame {
 /** Canvas size in CSS pixels. */
 width: number; height: number;
 /** The turning sheet: spine at x, top at y, w × h; without a back it shows its front through paper. */
 sheet: {x: number; y: number; w: number; h: number; front: Face; back?: Face; alpha: number};
 /** Pages lying still under the sheet; `outside` is the opacity of their parts beyond the sheet's own area. */
 under: {x: number; y: number; w: number; h: number; face: Face; outside: number}[];
 curl?: Curl;
 paper: [number, number, number];
}

const VS = `
attribute vec2 aUV;
uniform vec2 uView;
uniform vec4 uRect;   // x y w h (host pixels)
uniform vec4 uSheet;  // sheet spine x, top, w, h
uniform float uBend;  // 1 for the sheet mesh
uniform vec4 uCurl;   // axis point A, direction n
uniform vec2 uCurl2;  // radius, on
uniform float uMinShade;
varying vec2 vUV; varying float vShade; varying vec2 vQ;
const float PI = 3.14159265;
void main() {
 vec2 host; float z = 0.0; float shade = 1.0;
 if (uBend > 0.5) {
  vec2 P = aUV * uSheet.zw;
  float r = uCurl2.x;
  if (uCurl2.y > 0.5) {
   vec2 A = uCurl.xy, n = uCurl.zw;
   float d = dot(P - A, n);
   if (d > 0.0) {
    if (d < PI * r) {float phi = d / r; P += n * (r * sin(phi) - d); z = r * (1.0 - cos(phi)); shade = mix(uMinShade, 1.0, abs(cos(phi)));}
    else {P += n * (-d - (d - PI * r)); z = 2.0 * r + 0.5;}
   }
  }
  host = uSheet.xy + P;
  // A touch of perspective: what lifts comes closer.
  float cam = uSheet.w * 5.0;
  vec2 centre = uSheet.xy + vec2(0.0, uSheet.w * 0.5);
  host = centre + (host - centre) * (cam / (cam - z));
  gl_Position = vec4(host.x / uView.x * 2.0 - 1.0, 1.0 - host.y / uView.y * 2.0, 0.5 - z / cam, 1.0);
 } else {
  host = uRect.xy + aUV * uRect.zw;
  gl_Position = vec4(host.x / uView.x * 2.0 - 1.0, 1.0 - host.y / uView.y * 2.0, 0.9, 1.0);
 }
 vUV = aUV; vShade = shade; vQ = host - uSheet.xy;
}`;

const FS = `
precision highp float;
uniform sampler2D uTex0; uniform sampler2D uTex1;
uniform vec2 uU0; uniform vec2 uU1;
uniform float uBend; uniform float uSingle; uniform float uAlpha; uniform float uOutside;
uniform vec3 uPaper;
uniform vec4 uSheet; uniform vec4 uCurl; uniform vec2 uCurl2;
uniform float uShadow;
varying vec2 vUV; varying float vShade; varying vec2 vQ;
const float PI = 3.14159265;
float shadowAt(vec2 Q) {
 if (uCurl2.y < 0.5) return 0.0;
 vec2 A = uCurl.xy, n = uCurl.zw; float r = uCurl2.x; float W = uSheet.z, H = uSheet.w;
 float s = dot(Q - A, n);
 if (s >= 0.0) {
  // The page uncovered by the sheet darkens next to the curl (and not once the sheet lies flat again).
  float inside = step(0.0, Q.x) * step(Q.x, W) * step(0.0, Q.y) * step(Q.y, H);
  return inside * uShadow * smoothstep(0.0, 0.03 * W, r) * (1.0 - smoothstep(r, r + max(1.5 * r, 12.0), s));
 }
 // Next to the part already turned over, by how far the point lies outside it.
 vec2 R = Q - n * (2.0 * s - PI * r);
 vec2 o = max(vec2(max(-R.x, R.x - W), max(-R.y, R.y - H)), 0.0);
 return uShadow * 0.6 * smoothstep(0.0, 0.05 * W, r) * (1.0 - smoothstep(0.0, max(1.5 * r, 8.0), length(o)));
}
void main() {
 if (uBend > 0.5) {
  vec2 uv = vec2(mix(uU0.x, uU0.y, vUV.x), vUV.y);
  vec3 c;
  if (gl_FrontFacing) c = texture2D(uTex0, uv).rgb;
  else if (uSingle > 0.5) c = mix(texture2D(uTex0, uv).rgb, uPaper, 0.85);
  else c = texture2D(uTex1, vec2(mix(uU1.x, uU1.y, vUV.x), vUV.y)).rgb;
  c *= vShade;
  gl_FragColor = vec4(c * uAlpha, uAlpha);
 } else {
  vec3 c = texture2D(uTex0, vec2(mix(uU0.x, uU0.y, vUV.x), vUV.y)).rgb;
  vec2 Q = vQ;
  float inside = step(0.0, Q.x) * step(Q.x, uSheet.z) * step(0.0, Q.y) * step(Q.y, uSheet.w);
  float a = mix(uOutside, 1.0, inside);
  c *= 1.0 - shadowAt(Q);
  gl_FragColor = vec4(c * a, a);
 }
}`;

const COLS = 96, ROWS = 64;

export class CurlGL {
 readonly gl: WebGLRenderingContext;
 private prog: WebGLProgram;
 private mesh: {buf: WebGLBuffer; idx: WebGLBuffer; count: number};
 private quad: WebGLBuffer;
 private u: Record<string, WebGLUniformLocation | null> = {};
 private paperTex?: WebGLTexture;

 static create(canvas: HTMLCanvasElement): CurlGL | undefined {
  try {
   const gl = canvas.getContext('webgl', {antialias: true, alpha: true, premultipliedAlpha: true, depth: true, preserveDrawingBuffer: false});
   return gl ? new CurlGL(gl) : undefined;
  } catch {return undefined;}
 }

 private constructor(gl: WebGLRenderingContext) {
  this.gl = gl;
  const shader = (type: number, src: string) => {
   const s = gl.createShader(type)!;
   gl.shaderSource(s, src); gl.compileShader(s);
   if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
   return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl.VERTEX_SHADER, VS)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
  this.prog = p;
  for (const name of ['uView', 'uRect', 'uSheet', 'uBend', 'uCurl', 'uCurl2', 'uMinShade', 'uTex0', 'uTex1', 'uU0', 'uU1', 'uSingle', 'uAlpha', 'uOutside', 'uPaper', 'uShadow']) this.u[name] = gl.getUniformLocation(p, name);
  // The sheet: a grid of (COLS + 1) × (ROWS + 1) points.
  const verts = new Float32Array((COLS + 1) * (ROWS + 1) * 2);
  for (let j = 0, k = 0; j <= ROWS; j++) for (let i = 0; i <= COLS; i++) {verts[k++] = i / COLS; verts[k++] = j / ROWS;}
  const idx = new Uint16Array(COLS * ROWS * 6);
  for (let j = 0, k = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
   const a = j * (COLS + 1) + i, b = a + 1, c = a + COLS + 1, d = c + 1;
   idx.set([a, b, c, b, d, c], k); k += 6;
  }
  const buf = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
  const ib = gl.createBuffer()!; gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
  this.mesh = {buf, idx: ib, count: idx.length};
  this.quad = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
 }

 /** Uploads a picture (or replaces the one in `into`). */
 texture(src: TexImageSource, into?: WebGLTexture): WebGLTexture {
  const gl = this.gl, t = into ?? gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
 }
 /** A plain sheet of paper, for the side of a turn that has no page. */
 paper(color: string): WebGLTexture {
  const c = document.createElement('canvas'); c.width = c.height = 2;
  const x = c.getContext('2d')!; x.fillStyle = color; x.fillRect(0, 0, 2, 2);
  this.paperTex = this.texture(c, this.paperTex);
  return this.paperTex;
 }
 drop(t?: WebGLTexture) {if (t && t !== this.paperTex) this.gl.deleteTexture(t);}
 /** Gives the context back, so views that come and go do not pile up WebGL contexts. */
 dispose() {try {this.gl.getExtension('WEBGL_lose_context')?.loseContext();} catch {/* already gone */}}

 draw(f: TurnFrame) {
  const gl = this.gl, u = this.u, cv = gl.canvas as HTMLCanvasElement;
  gl.viewport(0, 0, cv.width, cv.height);
  gl.clearColor(0, 0, 0, 0); gl.clearDepth(1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(this.prog);
  gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.disable(gl.CULL_FACE);
  // The mesh runs clockwise on screen while its front faces the viewer.
  gl.frontFace(gl.CW);
  const loc = gl.getAttribLocation(this.prog, 'aUV');
  gl.enableVertexAttribArray(loc);
  const s = f.sheet, c = f.curl;
  gl.uniform2f(u.uView, f.width, f.height);
  gl.uniform4f(u.uSheet, s.x, s.y, s.w, s.h);
  gl.uniform4f(u.uCurl, c?.A.x ?? 0, c?.A.y ?? 0, c?.n.x ?? 1, c?.n.y ?? 0);
  gl.uniform2f(u.uCurl2, c?.r ?? 0, c ? 1 : 0);
  gl.uniform1f(u.uMinShade, CURL.minShade);
  gl.uniform1f(u.uShadow, CURL.shadowOpacity);
  gl.uniform3f(u.uPaper, ...f.paper);
  gl.uniform1i(u.uTex0, 0); gl.uniform1i(u.uTex1, 1);
  // Pages underneath.
  gl.uniform1f(u.uBend, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  for (const q of f.under) {
   gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, q.face.tex);
   gl.uniform4f(u.uRect, q.x, q.y, q.w, q.h);
   gl.uniform2f(u.uU0, q.face.u0, q.face.u1);
   gl.uniform1f(u.uOutside, q.outside);
   gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // The sheet.
  if (s.alpha <= 0) return;
  gl.uniform1f(u.uBend, 1);
  gl.uniform1f(u.uAlpha, s.alpha);
  gl.uniform1f(u.uSingle, s.back ? 0 : 1);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, s.front.tex);
  gl.uniform2f(u.uU0, s.front.u0, s.front.u1);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, (s.back ?? s.front).tex);
  gl.uniform2f(u.uU1, (s.back ?? s.front).u0, (s.back ?? s.front).u1);
  gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh.buf);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh.idx);
  gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
 }
}
