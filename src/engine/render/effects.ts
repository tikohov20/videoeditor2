/**
 * GPU effects. A clip drawn to a transparent, frame-sized layer goes through WebGL2 shaders (filters,
 * then the blend of a transition), and the result is drawn back onto the 2D canvas. Everything is
 * synchronous, works in workers, and is shared by the preview and the exporter.
 *
 * Textures hold premultiplied alpha, with their first row at the top of the image.
 */
import { TRANSITION_TYPES, isNeutralFilter } from '../../core/project';
import type { ClipFilter, TransitionType } from '../../core/types';

const VERTEX = `#version 300 es
uniform bool toScreen;
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
  uv = p * 0.5 + 0.5;
  if (toScreen) uv.y = 1.0 - uv.y;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const BLIT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color;
uniform sampler2D image;
void main() { color = texture(image, uv); }`;

const BLUR = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color;
uniform sampler2D image;
uniform vec2 direction;
uniform float radius;
void main() {
  vec4 sum = vec4(0.0);
  float total = 0.0;
  float sigma = max(radius / 2.0, 0.001);
  const int TAPS = 24;
  for (int i = -TAPS; i <= TAPS; i++) {
    float d = float(i) / float(TAPS) * radius;
    float w = exp(-d * d / (2.0 * sigma * sigma));
    sum += texture(image, uv + direction * d) * w;
    total += w;
  }
  color = sum / total;
}`;

const COLOR = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color;
uniform sampler2D image;
uniform sampler2D matte;
uniform bool matteOn;
uniform vec2 texel;
uniform float brightness, contrast, saturation, hue, temperature, tint, sepia, vignette, sharpen;
uniform bool keyOn;
uniform vec3 keyColor;
uniform float keySimilarity, keySmoothness;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
void main() {
  vec4 src = texture(image, uv);
  if (sharpen > 0.0) {
    vec4 around = texture(image, uv + vec2(texel.x, 0.0)) + texture(image, uv - vec2(texel.x, 0.0))
      + texture(image, uv + vec2(0.0, texel.y)) + texture(image, uv - vec2(0.0, texel.y));
    src = clamp(src + (src - around * 0.25) * sharpen * 2.0, 0.0, 1.0);
  }
  if (src.a <= 0.0) { color = vec4(0.0); return; }
  vec3 c = src.rgb / src.a;
  float alpha = src.a;
  if (matteOn) alpha *= dot(texture(matte, uv).rgb, LUMA);
  if (keyOn) {
    // Compare colour only (not lightness), so shadows on the screen key out too.
    mat3 toChroma = mat3(-0.169, 0.5, 0.0, -0.331, -0.419, 0.0, 0.5, -0.081, 0.0);
    float d = distance((toChroma * c).xy, (toChroma * keyColor).xy);
    float edge = keySimilarity * 0.6;
    float keep = smoothstep(edge, edge + max(keySmoothness * 0.3, 0.001), d);
    alpha *= keep;
    // Take the screen's colour out of what remains at the edge.
    if (keep < 1.0) c = mix(vec3(dot(c, LUMA)), c, keep);
  }
  c += brightness * 0.5;
  c = (c - 0.5) * (contrast >= 0.0 ? 1.0 + contrast * 2.0 : 1.0 + contrast) + 0.5;
  float l = dot(c, LUMA);
  c = mix(vec3(l), c, 1.0 + saturation);
  c += vec3(temperature, 0.0, -temperature) * 0.2 + vec3(tint, -tint, tint) * 0.1;
  if (hue != 0.0) {
    float a = radians(hue), s = sin(a), k = cos(a);
    vec3 axis = vec3(0.57735);
    c = c * k + cross(axis, c) * s + axis * dot(axis, c) * (1.0 - k);
  }
  if (sepia > 0.0) {
    vec3 toned = vec3(dot(c, vec3(0.393, 0.769, 0.189)), dot(c, vec3(0.349, 0.686, 0.168)), dot(c, vec3(0.272, 0.534, 0.131)));
    c = mix(c, toned, sepia);
  }
  if (vignette > 0.0) c *= 1.0 - vignette * smoothstep(0.35, 0.95, length((uv - 0.5) * 1.414));
  color = vec4(clamp(c, 0.0, 1.0) * alpha, alpha);
}`;

// `type` is an index into TRANSITION_TYPES; the cases below must stay in the same order.
const TRANSITION = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color;
uniform sampler2D from, to;
uniform float progress;
uniform int type;
uniform vec2 size;
const float PI = 3.14159265;
vec4 at(sampler2D t, vec2 c) {
  return (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0) ? vec4(0.0) : texture(t, c);
}
/** 0 before the edge reaches v, 1 after, with a small soft band. */
float sweep(float v, float p) {
  float e = p * 1.04 - 0.02;
  return 1.0 - smoothstep(e - 0.02, e + 0.02, v);
}
vec2 spin(vec2 c, float a) {
  vec2 d = (c - 0.5) * size;
  float s = sin(a), k = cos(a);
  return vec2(d.x * k - d.y * s, d.x * s + d.y * k) / size + 0.5;
}
vec4 soft(sampler2D t, vec2 c, float r) {
  vec4 sum = at(t, c);
  for (int i = 0; i < 12; i++) {
    float a = float(i) * PI / 6.0;
    sum += at(t, c + vec2(cos(a), sin(a) * size.x / size.y) * r) + at(t, c + vec2(cos(a), sin(a) * size.x / size.y) * r * 0.5);
  }
  return sum / 25.0;
}
void main() {
  float p = progress * progress * (3.0 - 2.0 * progress);
  vec4 a = at(from, uv), b = at(to, uv);
  if (type == 0) color = mix(a, b, p);
  else if (type == 1) color = p < 0.5 ? mix(a, vec4(0.0, 0.0, 0.0, 1.0), p * 2.0) : mix(vec4(0.0, 0.0, 0.0, 1.0), b, p * 2.0 - 1.0);
  else if (type == 2) color = p < 0.5 ? mix(a, vec4(1.0), p * 2.0) : mix(vec4(1.0), b, p * 2.0 - 1.0);
  else if (type == 3) color = mix(a, b, sweep(1.0 - uv.x, p));
  else if (type == 4) color = mix(a, b, sweep(uv.x, p));
  else if (type == 5) color = mix(a, b, sweep(1.0 - uv.y, p));
  else if (type == 6) color = mix(a, b, sweep(uv.y, p));
  else if (type == 7) { vec4 x = at(from, uv + vec2(p, 0.0)), y = at(to, uv + vec2(p - 1.0, 0.0)); color = y + x * (1.0 - y.a); }
  else if (type == 8) { vec4 x = at(from, uv - vec2(p, 0.0)), y = at(to, uv + vec2(1.0 - p, 0.0)); color = y + x * (1.0 - y.a); }
  else if (type == 9) { vec4 x = at(from, uv + vec2(0.0, p)), y = at(to, uv + vec2(0.0, p - 1.0)); color = y + x * (1.0 - y.a); }
  else if (type == 10) { vec4 x = at(from, uv - vec2(0.0, p)), y = at(to, uv + vec2(0.0, 1.0 - p)); color = y + x * (1.0 - y.a); }
  else if (type == 11) {
    color = mix(at(from, (uv - 0.5) / (1.0 + p) + 0.5), at(to, (uv - 0.5) / (0.5 + p * 0.5) + 0.5), p);
  }
  else if (type == 12) {
    float r = length((uv - 0.5) * size) / length(size * 0.5);
    color = mix(a, b, sweep(r, p));
  }
  else if (type == 13) {
    float r = sin(progress * PI) * 0.04;
    color = mix(soft(from, uv, r), soft(to, uv, r), p);
  }
  else if (type == 14) color = mix(at(from, spin(uv, p * PI * 0.5)), at(to, spin(uv, (p - 1.0) * PI * 0.5)), p);
  else {
    float strength = sin(progress * PI);
    float row = floor(uv.y * 24.0);
    float n = fract(sin(row * 12.9898 + floor(progress * 14.0) * 78.233) * 43758.5453);
    vec2 c = uv + vec2((n - 0.5) * 0.25 * strength, 0.0);
    float split = 0.012 * strength;
    vec4 x = at(from, c), y = at(to, c);
    vec4 main = p < 0.5 ? x : y;
    color = vec4(p < 0.5 ? at(from, c + vec2(split, 0.0)).r : at(to, c + vec2(split, 0.0)).r, main.g, p < 0.5 ? at(from, c - vec2(split, 0.0)).b : at(to, c - vec2(split, 0.0)).b, main.a);
  }
}`;

interface Pass {
  program: WebGLProgram;
  uniform(name: string): WebGLUniformLocation | null;
}

/** One render target. */
interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

export interface EffectSide {
  source: TexImageSource;
  filter?: ClipFilter;
  /** Same size as `source`. Bright keeps the picture, dark removes it. */
  matte?: TexImageSource;
}

class EffectCompositor {
  readonly canvas = new OffscreenCanvas(1, 1);
  private gl: WebGL2RenderingContext;
  private blit: Pass;
  private blur: Pass;
  private colorPass: Pass;
  private transition: Pass;
  private sources: WebGLTexture[];
  private mattes: WebGLTexture[];
  /** [side][blur horizontal, blur vertical, colour] */
  private targets: Target[][];
  private width = 0;
  private height = 0;

  constructor() {
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.blit = this.compile(BLIT);
    this.blur = this.compile(BLUR);
    this.colorPass = this.compile(COLOR);
    this.transition = this.compile(TRANSITION);
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.disable(gl.BLEND);
    this.sources = [this.texture(), this.texture()];
    this.mattes = [this.texture(), this.texture()];
    this.targets = [0, 1].map(() => [0, 1, 2].map(() => ({ texture: this.texture(), framebuffer: gl.createFramebuffer()! })));
  }

  get lost() {
    return this.gl.isContextLost();
  }

  private compile(fragment: string): Pass {
    const gl = this.gl;
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`Shader failed: ${gl.getShaderInfoLog(shader)}`);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Shader failed: ${gl.getProgramInfoLog(program)}`);
    const locations = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      uniform: (name) => {
        if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
        return locations.get(name)!;
      },
    };
  }

  private texture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private resize(width: number, height: number) {
    if (width === this.width && height === this.height) return;
    const gl = this.gl;
    this.width = this.canvas.width = width;
    this.height = this.canvas.height = height;
    for (const t of this.targets.flat()) {
      gl.bindTexture(gl.TEXTURE_2D, t.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.texture, 0);
    }
  }

  private draw(pass: Pass, target: Target | null, inputs: Record<string, WebGLTexture>, set: (gl: WebGL2RenderingContext) => void) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(pass.program);
    gl.uniform1i(pass.uniform('toScreen'), target ? 0 : 1);
    Object.entries(inputs).forEach(([name, texture], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(pass.uniform(name), i);
    });
    set(gl);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Upload one side and run its filter. `scale` is output pixels per project pixel. */
  private process(index: number, side: EffectSide, scale: number): WebGLTexture {
    const gl = this.gl;
    let current = this.sources[index];
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, current);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, side.source);
    const f = side.filter ?? {};
    if (isNeutralFilter(f) && !side.matte) return current;
    if (side.matte) {
      gl.bindTexture(gl.TEXTURE_2D, this.mattes[index]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, side.matte);
    }
    const [h, v, c] = this.targets[index];
    if (f.blur) {
      const radius = f.blur * scale;
      for (const [target, dx, dy] of [[h, 1, 0], [v, 0, 1]] as const) {
        const input = current;
        this.draw(this.blur, target, { image: input }, (g) => {
          g.uniform2f(this.blur.uniform('direction'), dx / this.width, dy / this.height);
          g.uniform1f(this.blur.uniform('radius'), radius);
        });
        current = target.texture;
      }
    }
    const input = current;
    this.draw(this.colorPass, c, { image: input, matte: this.mattes[index] }, (g) => {
      const u = (name: string) => this.colorPass.uniform(name);
      g.uniform1i(u('matteOn'), side.matte ? 1 : 0);
      g.uniform2f(u('texel'), 1 / this.width, 1 / this.height);
      g.uniform1i(u('keyOn'), f.keyColor ? 1 : 0);
      if (f.keyColor) {
        const n = parseInt(f.keyColor.slice(1), 16);
        g.uniform3f(u('keyColor'), ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
        g.uniform1f(u('keySimilarity'), f.keySimilarity ?? 0.4);
        g.uniform1f(u('keySmoothness'), f.keySmoothness ?? 0.2);
      }
      for (const key of ['brightness', 'contrast', 'saturation', 'hue', 'temperature', 'tint', 'sepia', 'vignette', 'sharpen'] as const) g.uniform1f(u(key), f[key] ?? 0);
    });
    return c.texture;
  }

  /** Filter one layer, and blend it with a second when `transition` is given. Returns the canvas holding the result. */
  render(width: number, height: number, scale: number, from: EffectSide, to?: EffectSide, transition?: { type: TransitionType; progress: number }): OffscreenCanvas {
    this.resize(width, height);
    const a = this.process(0, from, scale);
    if (to && transition) {
      const b = this.process(1, to, scale);
      this.draw(this.transition, null, { from: a, to: b }, (g) => {
        g.uniform1f(this.transition.uniform('progress'), transition.progress);
        g.uniform1i(this.transition.uniform('type'), TRANSITION_TYPES.findIndex((t) => t.id === transition.type));
        g.uniform2f(this.transition.uniform('size'), width, height);
      });
    } else {
      this.draw(this.blit, null, { image: a }, () => {});
    }
    return this.canvas;
  }
}

let compositor: EffectCompositor | null | undefined;

/** The shared compositor, or null where WebGL2 cannot run. */
export function getCompositor(): EffectCompositor | null {
  if (compositor === undefined || compositor?.lost) {
    try {
      compositor = new EffectCompositor();
    } catch (e) {
      console.warn('[effects] filters and transitions need WebGL2', e);
      compositor = null;
    }
  }
  return compositor;
}
