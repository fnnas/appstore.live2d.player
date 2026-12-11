import { localize, msg, type Text } from './i18n';

export type TextureMesh = { texture: number; uv: Float32Array; edges: Uint16Array };
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function createAtlas() {
  const dialog = element<HTMLDialogElement>('atlas');
  const handle = element('atlas-handle');
  const picker = element<HTMLSelectElement>('atlas-texture');
  const alpha = element<HTMLInputElement>('atlas-alpha');
  const viewport = element('atlas-viewport');
  const space = element('atlas-space');
  const canvas = element<HTMLCanvasElement>('atlas-canvas');
  const status = element('atlas-status');
  const zoomOut = element<HTMLButtonElement>('atlas-zoom-out');
  const zoomIn = element<HTMLButtonElement>('atlas-zoom-in');
  let fixedZoom: number | null = null;
  let windowX = 0, windowY = 0;
  let bitmap: ImageBitmap | undefined;
  let assets: number[] = [];
  let meshes: TextureMesh[] = [];
  let load: (id: number, signal: AbortSignal) => Promise<Blob>;
  let explain: (error: unknown) => Text;
  let pending: AbortController | undefined;

  function fitScale(image: ImageBitmap) {
    return Math.min(Math.max(1, viewport.clientWidth) / image.width, Math.max(1, viewport.clientHeight) / image.height, 1);
  }

  function updateZoom(scale?: number) {
    element('atlas-fit').setAttribute('aria-pressed', String(fixedZoom === null));
    element('atlas-native').setAttribute('aria-pressed', String(fixedZoom === 1));
    element('atlas-zoom-level').textContent = scale === undefined ? '' : `${Math.round(scale * 100)}%`;
    zoomOut.disabled = !bitmap || scale === undefined || scale <= Math.min(.0625, fitScale(bitmap));
    zoomIn.disabled = !bitmap || scale === undefined || scale >= 8;
  }

  function render() {
    if (!bitmap || !dialog.open) return;
    const w = Math.max(1, viewport.clientWidth), h = Math.max(1, viewport.clientHeight);
    const scale = fixedZoom ?? fitScale(bitmap);
    const imageWidth = bitmap.width * scale, imageHeight = bitmap.height * scale;
    space.style.width = `${Math.max(w, imageWidth)}px`;
    space.style.height = `${Math.max(h, imageHeight)}px`;
    const width = Math.max(1, viewport.clientWidth), height = Math.max(1, viewport.clientHeight);
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.style.width = `${width}px`;
    }
    if (canvas.height !== height) {
      canvas.height = height;
      canvas.style.height = `${height}px`;
    }
    viewport.toggleAttribute('data-pannable', imageWidth > width || imageHeight > height);
    updateZoom(scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.clearRect(0, 0, width, height);
    const x = Math.max(0, (width - imageWidth) / 2) - viewport.scrollLeft;
    const y = Math.max(0, (height - imageHeight) / 2) - viewport.scrollTop;
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(bitmap, x, y, imageWidth, imageHeight);
    if (alpha.checked) {
      const image = ctx.getImageData(0, 0, width, height);
      for (let i = 0; i < image.data.length; i += 4) {
        const opacity = image.data[i + 3];
        image.data[i] = image.data[i + 1] = image.data[i + 2] = opacity;
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    }
    ctx.beginPath();
    for (const { texture, uv, edges } of meshes) {
      if (texture !== picker.selectedIndex) continue;
      for (let i = 0; i < edges.length; i += 2) {
        const start = edges[i] * 2, end = edges[i + 1] * 2;
        if (end + 1 >= uv.length || start + 1 >= uv.length) continue;
        ctx.moveTo(x + uv[start] * imageWidth, y + (1 - uv[start + 1]) * imageHeight);
        ctx.lineTo(x + uv[end] * imageWidth, y + (1 - uv[end + 1]) * imageHeight);
      }
    }
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1d272d';
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#68edff';
    ctx.stroke();
  }

  async function choose() {
    pending?.abort();
    const active = pending = new AbortController();
    bitmap?.close();
    bitmap = undefined;
    canvas.hidden = true;
    updateZoom();
    localize(status, msg('resourceLoading'));
    try {
      const data = await load(assets[picker.selectedIndex], active.signal);
      const image = await createImageBitmap(data);
      if (active.signal.aborted) { image.close(); return; }
      bitmap = image;
      canvas.hidden = false;
      viewport.scrollTop = viewport.scrollLeft = 0;
      localize(status, `${image.width} × ${image.height} px`);
      render();
    } catch (error) {
      if (!active.signal.aborted) localize(status, explain(error));
    }
  }

  function zoom(scale: number | null, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    const image = bitmap;
    const oldScale = image ? fixedZoom ?? fitScale(image) : 1;
    fixedZoom = scale;
    if (!image || scale === null) {
      viewport.scrollTop = viewport.scrollLeft = 0;
      updateZoom();
      render();
      return;
    }
    const offsetX = Math.max(0, (viewport.clientWidth - image.width * oldScale) / 2);
    const offsetY = Math.max(0, (viewport.clientHeight - image.height * oldScale) / 2);
    const imageX = (viewport.scrollLeft + x - offsetX) / oldScale;
    const imageY = (viewport.scrollTop + y - offsetY) / oldScale;
    render();
    viewport.scrollLeft = imageX * scale - x + Math.max(0, (viewport.clientWidth - image.width * scale) / 2);
    viewport.scrollTop = imageY * scale - y + Math.max(0, (viewport.clientHeight - image.height * scale) / 2);
    render();
  }

  function zoomBy(factor: number, x?: number, y?: number) {
    if (!bitmap) return;
    const fitted = fitScale(bitmap);
    const scale = Math.max(Math.min(.0625, fitted), Math.min(8, (fixedZoom ?? fitted) * factor));
    zoom(scale, x, y);
  }

  function moveWindow(dx: number, dy: number) {
    const bounds = dialog.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    windowX += Math.max(-bounds.left, Math.min(dx, width - bounds.right));
    windowY += Math.max(-bounds.top, Math.min(dy, height - bounds.bottom));
    dialog.style.translate = `${windowX}px ${windowY}px`;
  }

  function drag(target: HTMLElement, start: (event: PointerEvent) => boolean, move: (x: number, y: number) => void,
    state: HTMLElement, attribute: string) {
    let pointer: { id: number; x: number; y: number } | undefined;
    target.addEventListener('pointerdown', event => {
      if (pointer || event.button !== 0 || !start(event)) return;
      event.preventDefault();
      target.setPointerCapture(event.pointerId);
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      state.setAttribute(attribute, '');
    });
    target.addEventListener('pointermove', event => {
      if (pointer?.id !== event.pointerId) return;
      move(event.clientX - pointer.x, event.clientY - pointer.y);
      pointer.x = event.clientX;
      pointer.y = event.clientY;
    });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      target.addEventListener(event, input => {
        if ((input as PointerEvent).pointerId !== pointer?.id) return;
        pointer = undefined;
        state.removeAttribute(attribute);
      });
    }
  }
  drag(handle, event => !(event.target instanceof Element && event.target.closest('button')), moveWindow, dialog, 'data-moving');
  drag(canvas, () => viewport.hasAttribute('data-pannable'), (dx, dy) => {
    viewport.scrollLeft -= dx;
    viewport.scrollTop -= dy;
  }, viewport, 'data-panning');

  element('atlas-fit').onclick = () => zoom(null);
  element('atlas-native').onclick = () => zoom(1);
  zoomOut.onclick = () => zoomBy(1 / 1.25);
  zoomIn.onclick = () => zoomBy(1.25);
  dialog.addEventListener('keydown', event => {
    if (!bitmap || event.defaultPrevented || event.isComposing) return;
    if (event.key === '0') zoom(null);
    else if (event.key === '+' || event.key === '=') zoomBy(1.2);
    else if (event.key === '-') zoomBy(1 / 1.2);
    else return;
    event.preventDefault();
  });
  viewport.addEventListener('wheel', event => {
    if ((!event.ctrlKey && !event.metaKey) || !bitmap || !event.deltaY) return;
    event.preventDefault();
    const bounds = viewport.getBoundingClientRect();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1);
    const factor = Math.exp(Math.max(-3, Math.min(3, -delta * .0015)));
    zoomBy(factor, event.clientX - bounds.left, event.clientY - bounds.top);
  }, { passive: false });
  alpha.onchange = render;
  picker.onchange = () => void choose();
  viewport.onscroll = render;
  new ResizeObserver(render).observe(viewport);
  window.addEventListener('resize', () => { if (dialog.open) moveWindow(0, 0); });
  dialog.onclose = () => {
    pending?.abort();
    bitmap?.close();
    bitmap = undefined;
    meshes = [];
  };

  return {
    open(textureAssets: number[], textureMeshes: TextureMesh[], draw: typeof load, errorText: typeof explain, slot?: number) {
      if (!textureAssets.length) return;
      assets = textureAssets;
      meshes = textureMeshes;
      load = draw;
      explain = errorText;
      picker.replaceChildren(...assets.map((_, index) => new Option(`#${index}`, String(index))));
      picker.selectedIndex = Math.max(0, Math.min(textureAssets.length - 1, slot ?? textureMeshes[0]?.texture ?? 0));
      windowX = windowY = 0;
      dialog.style.removeProperty('translate');
      dialog.showModal();
      zoom(null);
      void choose();
    }
  };
}
