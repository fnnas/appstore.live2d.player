import { rgbaTextureBytes } from './model-statistics/count.mjs';

type Texture = { handle: WebGLTexture; users: number };
const pools = new WeakMap<WebGL2RenderingContext, Map<string, Texture>>();

export function discardTextures(gl: WebGL2RenderingContext) {
  pools.delete(gl);
}

export function acquireTexture(gl: WebGL2RenderingContext, texture: ImageBitmap, key?: string) {
  let pool = pools.get(gl);
  if (!pool) pools.set(gl, pool = new Map());
  let record = key ? pool.get(key) : undefined;
  if (!record) {
    const handle = gl.createTexture();
    if (!handle) throw Error('texture-invalid');
    try {
      gl.bindTexture(gl.TEXTURE_2D, handle);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texture);
      gl.generateMipmap(gl.TEXTURE_2D);
      if (gl.getError() !== gl.NO_ERROR) throw Error('texture-invalid');
    } catch (error) {
      gl.deleteTexture(handle);
      throw error;
    }
    record = { handle, users: 0 };
    if (key) pool.set(key, record);
  }
  const shared = record;
  shared.users++;
  return {
    handle: shared.handle,
    bytes: rgbaTextureBytes(texture),
    release() {
      if (--shared.users) return;
      if (key) pool.delete(key);
      gl.deleteTexture(shared.handle);
    }
  };
}
