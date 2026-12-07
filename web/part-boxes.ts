export type PartBox = {
  part: number;
  left: number;
  bottom: number;
  right: number;
  top: number;
  front: number;
  caption?: { left: number; right: number; top: number; bottom: number };
};

const vertex = `#version 300 es
uniform mat4 matrix;
uniform vec4 bounds;
uniform bool wireframe;
uniform bool caption;
uniform vec4 captionBounds;
in vec2 position;
out vec2 uv;
void main() {
  uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  gl_Position = caption ? vec4(mix(captionBounds.xy, captionBounds.zw, uv), 0.0, 1.0) :
    matrix * vec4(wireframe ? position : mix(bounds.xy, bounds.zw, uv), 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision mediump float;
uniform vec2 size;
uniform vec3 tint;
uniform bool wireframe;
uniform bool picking;
uniform bool caption;
uniform sampler2D labelTexture;
in vec2 uv;
out vec4 color;
void main() {
  if (caption) {
    vec4 label = texture(labelTexture, vec2(uv.x, 1.0 - uv.y));
    color = picking ? vec4(label.a, 0.0, label.a, label.a) : label;
    return;
  }
  if (wireframe) {
    color = vec4(0.11, 0.65, 0.76, 0.8);
    return;
  }
  vec2 edge = min(uv, 1.0 - uv) * size;
  float edgeDistance = min(edge.x, edge.y);
  float outline = 1.0 - smoothstep(2.5, 3.5, edgeDistance);
  float stroke = smoothstep(0.5, 1.0, edgeDistance) * (1.0 - smoothstep(1.8, 2.5, edgeDistance));
  float alpha = max(0.8 * outline, stroke);
  if (picking) {
    color = vec4(alpha, 0.0, alpha, alpha);
    return;
  }
  color = vec4(tint * stroke, alpha);
}`;

type Painter = ReturnType<typeof createPainter>;
const painters = new WeakMap<WebGL2RenderingContext, Painter>();

function createPainter(gl: WebGL2RenderingContext) {
  function compile(type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  }
  const program = gl.createProgram();
  const vao = gl.createVertexArray();
  const meshVao = gl.createVertexArray();
  const positions = gl.createBuffer();
  const indices = gl.createBuffer();
  const vs = compile(gl.VERTEX_SHADER, vertex);
  const fs = compile(gl.FRAGMENT_SHADER, fragment);
  if (program && vao && vs && fs) {
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!program || !vao || !meshVao || !positions || !indices || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.deleteVertexArray(vao);
    gl.deleteVertexArray(meshVao);
    gl.deleteBuffer(positions);
    gl.deleteBuffer(indices);
    return null;
  }
  const matrix = gl.getUniformLocation(program, 'matrix');
  const bounds = gl.getUniformLocation(program, 'bounds');
  const size = gl.getUniformLocation(program, 'size');
  const tint = gl.getUniformLocation(program, 'tint');
  const wireframe = gl.getUniformLocation(program, 'wireframe');
  const picking = gl.getUniformLocation(program, 'picking');
  const caption = gl.getUniformLocation(program, 'caption');
  const captionBounds = gl.getUniformLocation(program, 'captionBounds');
  const labelTexture = gl.getUniformLocation(program, 'labelTexture');
  const position = gl.getAttribLocation(program, 'position');
  gl.bindVertexArray(meshVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, positions);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(position);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  function begin(transform: Float32Array) {
    // Cubism selects the framebuffer for this drawable, including offscreen groups.
    gl.disable(gl.CULL_FACE);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    gl.uniformMatrix4fv(matrix, false, transform);
    gl.uniform1i(caption, 0);
  }

  function end() {
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }

  const labels = new Map<string, { texture: WebGLTexture; width: number; height: number }>();
  const labelCanvas = document.createElement('canvas');
  const font = '600 12px system-ui, sans-serif';
  function label(name: string) {
    const cached = labels.get(name);
    if (cached) return cached;
    const context = labelCanvas.getContext('2d');
    if (!context) return;
    context.font = font;
    const width = Math.ceil(Math.min(200, context.measureText(name).width + 12));
    const height = 20;
    labelCanvas.width = width;
    labelCanvas.height = height;
    context.fillStyle = 'rgba(21, 26, 32, .88)';
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#ffe1a6';
    context.font = font;
    context.textBaseline = 'middle';
    context.fillText(name, 6, height / 2, width - 12);
    const texture = gl.createTexture();
    if (!texture) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const unpack = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, labelCanvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, unpack);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (labels.size >= 512) {
      const first = labels.keys().next().value!;
      gl.deleteTexture(labels.get(first)!.texture);
      labels.delete(first);
    }
    const entry = { texture, width, height };
    labels.set(name, entry);
    return entry;
  }

  return {
    draw(box: PartBox, transform: Float32Array, scale: number, selected: boolean, pick: boolean) {
      begin(transform);
      gl.bindVertexArray(vao);
      gl.uniform1i(wireframe, 0);
      gl.uniform1i(picking, Number(pick));
      gl.uniform4f(bounds, box.left, box.bottom, box.right, box.top);
      gl.uniform2f(size, (box.right - box.left) * scale, (box.top - box.bottom) * scale);
      gl.uniform3f(tint, 1, selected ? .95 : .68, selected ? .65 : .18);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      end();
    },
    mesh(vertices: Float32Array, edges: Uint16Array, transform: Float32Array) {
      begin(transform);
      gl.bindVertexArray(meshVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, positions);
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STREAM_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, edges, gl.STREAM_DRAW);
      gl.uniform1i(wireframe, 1);
      gl.drawElements(gl.LINES, edges.length, gl.UNSIGNED_SHORT, 0);
      end();
    },
    label(box: PartBox, name: string, transform: Float32Array, width: number, height: number, pick: boolean) {
      if (!name || width <= 0 || height <= 0) return;
      const corners = [[box.left, box.bottom], [box.right, box.bottom], [box.left, box.top], [box.right, box.top]];
      const xs = corners.map(([x, y]) => transform[0] * x + transform[4] * y + transform[12]);
      const ys = corners.map(([x, y]) => transform[1] * x + transform[5] * y + transform[13]);
      if (Math.max(...xs) < -1 || Math.min(...xs) > 1 || Math.max(...ys) < -1 || Math.min(...ys) > 1) return;
      const entry = label(name);
      if (!entry) return;
      const w = Math.min(2, 2 * entry.width / width), h = Math.min(2, 2 * entry.height / height);
      const left = Math.max(-1, Math.min(1 - w, Math.min(...xs)));
      const top = Math.max(-1 + h, Math.min(1, Math.max(...ys) + h));
      begin(transform);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.uniform1i(labelTexture, 0);
      gl.uniform1i(caption, 1);
      gl.uniform1i(picking, Number(pick));
      gl.uniform4f(captionBounds, left, top - h, left + w, top);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      end();
      return { left: left * width / 2, right: (left + w) * width / 2,
        top: -top * height / 2, bottom: -(top - h) * height / 2 };
    },
    release() {
      gl.deleteProgram(program);
      gl.deleteVertexArray(vao);
      gl.deleteVertexArray(meshVao);
      gl.deleteBuffer(positions);
      gl.deleteBuffer(indices);
      for (const { texture } of labels.values()) gl.deleteTexture(texture);
      labels.clear();
    }
  };
}

export function partBoxPainter(gl: WebGL2RenderingContext) {
  if (!painters.has(gl)) painters.set(gl, createPainter(gl));
  return painters.get(gl);
}

export function releasePartBoxPainter(gl: WebGL2RenderingContext) {
  painters.get(gl)?.release();
  painters.delete(gl);
}
