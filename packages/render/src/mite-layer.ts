import type { CarrierArt } from './art.ts';

/**
 * Draws thousands of mites in one go (D71). Each `drawImage` costs the script time, and 5,000 of them in
 * every frame are too many for a fast screen. WebGL takes all places at once and turns the pictures
 * itself. It only copies small pictures: no light, no shadows, no effects.
 */

/** Numbers for each mite: x and y in pixels, cosine and sine of where it heads, frame, and which picture. */
export const MITE_FIELDS = 6;

export interface MiteLayer {
  readonly canvas: HTMLCanvasElement;
  /** Draws the first `count` mites of `places`. `hex` is the size of a hex in pixels. */
  draw(places: Float32Array, count: number, hex: number): void;
}

/** Large enough for the closest zoom of most screens. Smaller sizes come from it by themselves. */
const FRAME_PX = 256;

const VERTEX = `#version 300 es
in vec2 corner; in vec2 at; in vec2 way; in vec2 cell;
uniform vec2 view; uniform vec2 size; uniform vec2 cells;
out vec2 uv;
void main() {
  vec2 p = corner * size;
  // The picture walks down.
  vec2 turned = vec2(p.x * way.y + p.y * way.x, -p.x * way.x + p.y * way.y);
  vec2 px = (at + turned) / view * 2.0 - 1.0;
  gl_Position = vec4(px.x, -px.y, 0.0, 1.0);
  uv = (corner + 0.5 + cell) / cells;
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 uv; uniform sampler2D picture; out vec4 color;
void main() { color = texture(picture, uv); }`;

/** How large a badge is, against the width of a mite. */
const BADGE = 0.42;

/** All frames of all pictures: a column for each frame, a row for each picture. */
function sheetOf(images: readonly (readonly HTMLImageElement[])[], arts: readonly CarrierArt[]): HTMLCanvasElement {
  const sheet = document.createElement('canvas');
  const height = Math.round((FRAME_PX * arts[0]!.height) / arts[0]!.width);
  [sheet.width, sheet.height] = [FRAME_PX * arts[0]!.frames, height * arts.length];
  const ctx = sheet.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  images.forEach(([mite, badge], row) => {
    ctx.drawImage(mite!, 0, row * height, sheet.width, height);
    if (!badge) return;
    const size = FRAME_PX * BADGE;
    for (let i = 0; i < arts[0]!.frames; i++) ctx.drawImage(badge, (i + 0.5) * FRAME_PX - size / 2, (row + 0.5) * height - size / 2, size, size);
  });
  return sheet;
}

/** All pictures need the same size and the same number of frames. Nothing shows until they have loaded. */
export function createMiteLayer(arts: readonly CarrierArt[], onProblem: (text: string) => void): MiteLayer {
  const canvas = document.createElement('canvas');
  const { frames, width, height } = arts[0]!;
  let sheet: HTMLCanvasElement | undefined;
  const load = Promise.all(arts.map(({ src, badge }) => Promise.all((badge ? [src, badge] : [src]).map(async (file) => {
    const image = new Image();
    image.src = file;
    await image.decode();
    return image;
  })))).then((images) => (sheet = sheetOf(images, arts)));
  load.catch(() => onProblem('The pictures of mites did not load'));

  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
  if (!gl) {
    onProblem('No WebGL here, so many mites at once will be slow');
    return drawOneByOne(canvas, () => sheet, arts);
  }

  let program: WebGLProgram | undefined;
  let places: WebGLBuffer | undefined;
  let hasTexture = false;
  const uniform = (name: string) => gl.getUniformLocation(program!, name);

  function prepare() {
    hasTexture = false;
    program = gl!.createProgram();
    for (const [kind, source] of [[gl!.VERTEX_SHADER, VERTEX], [gl!.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl!.createShader(kind)!;
      gl!.shaderSource(shader, source);
      gl!.compileShader(shader);
      gl!.attachShader(program, shader);
    }
    gl!.linkProgram(program);
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) {
      if (!gl!.isContextLost()) onProblem(`Mites cannot be drawn: ${gl!.getProgramInfoLog(program)}`);
      program = undefined;
      return;
    }
    gl!.useProgram(program);
    const attribute = (name: string, size: number, stride: number, offset: number, each: number) => {
      const slot = gl!.getAttribLocation(program!, name);
      gl!.enableVertexAttribArray(slot);
      gl!.vertexAttribPointer(slot, size, gl!.FLOAT, false, stride * 4, offset * 4);
      gl!.vertexAttribDivisor(slot, each);
    };
    gl!.bindBuffer(gl!.ARRAY_BUFFER, gl!.createBuffer());
    gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl!.STATIC_DRAW);
    attribute('corner', 2, 2, 0, 0);
    places = gl!.createBuffer();
    gl!.bindBuffer(gl!.ARRAY_BUFFER, places);
    attribute('at', 2, MITE_FIELDS, 0, 1);
    attribute('way', 2, MITE_FIELDS, 2, 1);
    attribute('cell', 2, MITE_FIELDS, 4, 1);
    gl!.enable(gl!.BLEND);
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
  }
  prepare();
  // The browser may take the graphics card away, for example after sleep.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    program = undefined;
  });
  canvas.addEventListener('webglcontextrestored', prepare);

  function upload(picture: HTMLCanvasElement) {
    gl!.bindTexture(gl!.TEXTURE_2D, gl!.createTexture());
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, picture);
    gl!.generateMipmap(gl!.TEXTURE_2D);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR_MIPMAP_LINEAR);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    hasTexture = true;
  }

  return {
    canvas,
    draw(data, count, hex) {
      if (!program) return;
      if (sheet && !hasTexture) upload(sheet);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!hasTexture || count === 0) return;
      gl.uniform2f(uniform('view'), canvas.width, canvas.height);
      gl.uniform2f(uniform('size'), width * hex, height * hex);
      gl.uniform2f(uniform('cells'), frames, arts.length);
      gl.bindBuffer(gl.ARRAY_BUFFER, places!);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * MITE_FIELDS), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    },
  };
}

/** The same picture without WebGL. */
function drawOneByOne(canvas: HTMLCanvasElement, sheetNow: () => HTMLCanvasElement | undefined, arts: readonly CarrierArt[]): MiteLayer {
  const ctx = canvas.getContext('2d')!;
  const { frames, width, height } = arts[0]!;
  return {
    canvas,
    draw(data, count, hex) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const sheet = sheetNow();
      if (!sheet) return;
      const [cellWidth, cellHeight] = [sheet.width / frames, sheet.height / arts.length];
      for (let i = 0; i < count * MITE_FIELDS; i += MITE_FIELDS) {
        const [x, y, cos, sin, frame, row] = data.subarray(i, i + MITE_FIELDS) as unknown as [number, number, number, number, number, number];
        ctx.setTransform(sin, -cos, cos, sin, x, y);
        ctx.drawImage(sheet, frame * cellWidth, row * cellHeight, cellWidth, cellHeight, (-width * hex) / 2, (-height * hex) / 2, width * hex, height * hex);
      }
    },
  };
}
