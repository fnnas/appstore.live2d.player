import { shortcuts } from './shortcuts';
import { idleEntries } from './motion-order';
import { PlayerModel } from './renderer';
import { localLip } from './local-lip';
import { waveform } from './waveform';
import { maxMotionSyncSeconds } from './formats/motionsync3/player';
import { createParameterTrace } from './parameter-trace';
import { createMotionCurves } from './motion-curves/view';
import { localize, msg, t, type Text } from './i18n';
import type { MessageKey } from './messages';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => element<HTMLInputElement>(id);
const button = (id: string) => element<HTMLButtonElement>(id);
const select = (id: string) => element<HTMLSelectElement>(id);
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
type Kind = 'parameters' | 'parts';
type Field = ReturnType<PlayerModel['getFields']>[number];
type VisibleField = { field: Field; range: HTMLInputElement; number: HTMLInputElement; reset: HTMLButtonElement };
type Label = { name: string; group: string };
export type AudioObservation = 'tapAudioReady' | 'tapAudioPlaying' | 'tapAudioMuted' | 'audioBlocked';

function formatValue(value: number) { return Number(value.toFixed(4)).toString(); }
function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}
function labels(entries: unknown): Map<string, Label> {
  const map = new Map<string, Label>();
  if (Array.isArray(entries)) for (const entry of entries) {
    if (typeof entry?.Id !== 'string') continue;
    map.set(entry.Id, {
      name: typeof entry.Name === 'string' ? entry.Name.slice(0, 120) : '',
      group: typeof entry.GroupId === 'string' ? entry.GroupId : ''
    });
  }
  return map;
}

export function createControls({
  toast, selectIdle, clearMotionSelection, stage, canvas, paintScene, sceneSize, isPreviewVisible, inspectAudio
}: {
  toast: (message: Text) => void;
  selectIdle: () => void;
  clearMotionSelection: () => void;
  stage: HTMLElement;
  canvas: HTMLCanvasElement;
  paintScene: () => HTMLCanvasElement;
  sceneSize: () => number;
  isPreviewVisible: () => boolean;
  inspectAudio: () => void;
}) {
  let model: PlayerModel | null = null;
  let display: Record<string, Map<string, Label>> = {};
  let visible: VisibleField[] = [];
  const expandedPartDetails = new WeakMap<PlayerModel, Set<number>>();
  const parameterTrace = createParameterTrace();
  const motionCurves = createMotionCurves(seekTo);
  let lastRefresh = -Infinity;
  const workspace = stage.closest<HTMLElement>('.workspace')!;
  let audioContext: AudioContext | null = null;
  type Sound = { audio: HTMLAudioElement; url: string; starting: boolean; blocked: boolean;
    data: Blob; mapping?: string; motionSync: 'idle' | 'loading' | 'ready' | 'failed';
    observe?: (status: AudioObservation) => void;
    source?: MediaElementAudioSourceNode; analyser?: AnalyserNode; samples?: Float32Array<ArrayBuffer> };
  const sounds = new Map<PlayerModel, Sound>();
  const localVoice = localLip(() => audioContext ??= new AudioContext(), () => setPause(true));
  const wave = waveform(() => setPause(true), seconds => {
    if (model) seekTo(seconds + model.audioDelay / 1000);
  });
  const names = new WeakMap<PlayerModel, string>();
  const captions = new WeakMap<NonNullable<PlayerModel['track']>, string>();
  const caption = element('motion-caption');
  const showMotionText = input('show-motion-text');
  const captionPreference = 'live2d-player.show-motion-text';
  let captionsEnabled = true;
  try { captionsEnabled = localStorage.getItem(captionPreference) !== 'false'; } catch {}
  showMotionText.onchange = () => {
    captionsEnabled = showMotionText.checked;
    try { localStorage.setItem(captionPreference, String(captionsEnabled)); } catch {}
    syncCaption();
  };
  const preferences = new WeakMap<PlayerModel, { mute: boolean; volume: number; lips: boolean; idle: boolean }>();
  function prefs(owner: PlayerModel) {
    let value = preferences.get(owner);
    if (!value) {
      value = { mute: false, volume: 1, lips: owner.hasMotionSync, idle: true };
      preferences.set(owner, value);
    }
    return value;
  }

  function resetAudio(owner: PlayerModel) {
    const sound = sounds.get(owner);
    if (sound) {
      sounds.delete(owner);
      if (model === owner) wave.bind();
      sound.audio.pause();
      sound.audio.removeAttribute('src');
      sound.source?.disconnect();
      sound.analyser?.disconnect();
      URL.revokeObjectURL(sound.url);
    }
    owner.lipLevel = 0;
    owner.resetMotionSync();
  }

  function setAudio(data: Blob, owner: PlayerModel, mapping: string | undefined, onDecodeError: () => void,
    observe?: Sound['observe']) {
    resetAudio(owner);
    const audio = new Audio();
    const sound: Sound = { audio, url: URL.createObjectURL(data), starting: false, blocked: false,
      data, mapping, observe, motionSync: 'idle' };
    sounds.set(owner, sound);
    if (owner === model) wave.bind(sound);
    audio.src = sound.url;
    audio.addEventListener('error', () => {
      if (sounds.get(owner) !== sound) return;
      onDecodeError();
      toast(msg('audioDecodeFailed'));
      resetAudio(owner);
    }, { once: true });
    audio.addEventListener('loadedmetadata', () => {
      applyAudio(owner);
      syncAudio(owner, true);
    });
    if (observe) {
      const muted = () => audio.muted || audio.volume === 0;
      audio.addEventListener('loadeddata', () => {
        if (sounds.get(owner) === sound && !sound.blocked) {
          observe(muted() ? 'tapAudioMuted' : audio.paused ? 'tapAudioReady' : 'tapAudioPlaying');
        }
      }, { once: true });
      audio.addEventListener('playing', () => {
        if (sounds.get(owner) === sound) observe(muted() ? 'tapAudioMuted' : 'tapAudioPlaying');
      });
    }
    applyAudio(owner);
    syncAudio(owner, true);
  }

  function activateAudio(owner = model) {
    if (!owner) return;
    const sound = sounds.get(owner);
    if (sound) sound.blocked = false;
    if (prefs(owner).lips) {
      try {
        audioContext ??= new AudioContext();
        if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {});
      } catch {}
    }
  }

  function applyAudio(owner: PlayerModel) {
    const sound = sounds.get(owner);
    if (!sound) return;
    const { audio } = sound;
    const settings = prefs(owner);
    audio.muted = settings.mute;
    audio.volume = settings.volume;
    audio.playbackRate = owner.speed;
    if (settings.lips && owner.hasMotionSync && sound.motionSync === 'idle' &&
        Number.isFinite(audio.duration) && audio.duration > 0) {
      if (audio.duration > maxMotionSyncSeconds) {
        sound.motionSync = 'failed';
        toast(msg('lipSyncUnavailable'));
      } else {
        sound.motionSync = 'loading';
        void owner.setMotionSyncAudio(sound.data, sound.mapping).then(() => {
          if (sounds.get(owner) !== sound) return;
          sound.motionSync = 'ready';
          syncAudio(owner, true);
        }).catch(() => {
          if (sounds.get(owner) !== sound) return;
          sound.motionSync = 'failed';
          toast(msg('lipSyncUnavailable'));
        });
      }
    }
    if (!settings.lips || !owner.lipIds.length || sound.source) return;
    try {
      audioContext ??= new AudioContext();
      sound.analyser = audioContext.createAnalyser();
      sound.analyser.fftSize = 256;
      sound.samples = new Float32Array(sound.analyser.fftSize);
      sound.source = audioContext.createMediaElementSource(audio);
      sound.source.connect(sound.analyser);
      sound.analyser.connect(audioContext.destination);
      void audioContext.resume().catch(() => {});
    } catch {
      toast(msg('lipSyncUnavailable'));
    }
  }

  function syncAudio(owner: PlayerModel, force = false) {
    const sound = sounds.get(owner), track = owner.track;
    if (!sound || !track) return;
    const { audio } = sound;
    const time = track.time - owner.audioDelay / 1000;
    const validTime = time >= 0 && Number.isFinite(audio.duration) && time < audio.duration;
    const shouldPlay = isPreviewVisible() && !document.hidden && !owner.paused && !owner.previewPose && time >= 0 && track.time < track.duration &&
      (!Number.isFinite(audio.duration) || validTime);
    if (validTime && (force || Math.abs(audio.currentTime - time) > .22)) audio.currentTime = time;
    if (!shouldPlay) audio.pause();
    else if (audio.paused && !sound.starting && !sound.blocked) {
      sound.starting = true;
      void audio.play().catch(error => {
        if (sounds.get(owner) !== sound) return;
        if (error.name === 'NotAllowedError') {
          sound.blocked = true;
          toast(msg('audioBlocked'));
          sound.observe?.('audioBlocked');
        }
      }).finally(() => { sound.starting = false; });
    }
    owner.motionSyncTime = prefs(owner).lips && sound.motionSync === 'ready' && validTime ? time : -1;
    if (sound.analyser && sound.samples && !audio.paused && prefs(owner).lips) {
      sound.analyser.getFloatTimeDomainData(sound.samples);
      let energy = 0;
      for (const value of sound.samples) energy += value * value;
      owner.lipLevel = Math.min(1, Math.sqrt(energy / sound.samples.length) * 4);
    } else owner.lipLevel = 0;
  }

  function syncCaption() {
    const track = model?.track;
    const text = track && track.time < track.duration && !model?.previewPose && showMotionText.checked && isPreviewVisible()
      ? captions.get(track) ?? '' : '';
    if (caption.textContent !== text) caption.textContent = text;
  }

  function transport() {
    const track = model?.track;
    const timeline = input('timeline');
    timeline.disabled = !track;
    button('restart-motion').disabled = button('stop-motion').disabled = !track;
    for (const key of ['previous-frame', 'next-frame', 'seek-exact', 'apply-range']) button(key).disabled = !track;
    button('clear-range').disabled = !track?.interval;
    button('apply-range').setAttribute('aria-pressed', String(Boolean(track?.interval)));
    const duration = track?.duration ?? 0;
    const time = track?.time ?? 0;
    timeline.max = String(duration || 1);
    timeline.valueAsNumber = time;
    element('play-time').textContent = `${formatTime(time)} / ${formatTime(duration)}`;
    const ended = Boolean(track && time >= duration);
    const paused = Boolean(model?.paused);
    const action = paused ? 'resume' : ended ? 'play' : 'pause';
    const pauseButton = button('pause');
    if (pauseButton.dataset.i18n !== action) {
      pauseButton.dataset.i18n = action;
      pauseButton.textContent = t(action);
    }
    button('pause').setAttribute('aria-pressed', String(paused));
    motionCurves.update(track ?? null);
  }

  function showTrack() {
    syncCaption();
    const name = (model && names.get(model)) || msg('noMotionSelected');
    localize(element('playing-name'), name);
    localize(element('playing-name'), name, 'title');
    const track = model?.track;
    input('loop-from').value = String(track?.interval?.[0] ?? 0);
    input('loop-to').value = String(track?.interval?.[1] ?? track?.duration ?? 0);
    input('seek-seconds').value = String(Number((track?.time ?? 0).toFixed(3)));
    const events = element('motion-events');
    events.replaceChildren();
    for (const event of track?.events ?? []) {
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = `${event.time.toFixed(3)} s · ${event.value}`;
      jump.onclick = () => seekTo(event.time);
      events.append(jump);
    }
    transport();
  }

  function seekTo(time: number) {
    if (!model?.track || !Number.isFinite(time)) return;
    model.seek(time);
    input('seek-seconds').value = String(Number(model.track.time.toFixed(3)));
    setPause(true);
  }

  function started(name: string | undefined, owner: PlayerModel, text?: string) {
    resetAudio(owner);
    if (name) names.set(owner, name);
    else names.delete(owner);
    if (owner.track && text) captions.set(owner.track, text);
    if (model === owner) showTrack();
  }

  function stopTrack() {
    if (!model) return;
    model.stopMotion();
    started(undefined, model);
    clearMotionSelection();
  }

  function setPause(value: boolean, owner = model) {
    if (!owner) return;
    owner.paused = value;
    activateAudio(owner);
    syncAudio(owner, true);
    if (model === owner) { transport(); syncCaption(); }
  }

  function updateView() {
    if (!model) return;
    const zoom = Math.round(model.zoom * 100);
    element('zoom-level').textContent = `${zoom}%`;
    element('view-zoom-value').textContent = `${zoom}%`;
    input('view-zoom').valueAsNumber = zoom;
    input('rotation').valueAsNumber = model.rotation;
    element('rotation-value').textContent = `${model.rotation}°`;
    input('flip-x').checked = model.flipX;
    input('flip-y').checked = model.flipY;
    input('model-opacity').valueAsNumber = Math.round(model.opacity * 100);
    element('model-opacity-value').textContent = `${input('model-opacity').value}%`;
  }

  function setBackground() {
    const value = select('background').value;
    input('background-color').hidden = value !== 'custom';
    const color = value === 'custom' ? input('background-color').value : value;
    stage.dataset.background = value === 'transparent' ? 'transparent' : color.startsWith('#') ? 'solid' : 'theme';
    stage.style.setProperty('--chosen-background', color.startsWith('#') ? color : '');
  }

  function snapshot() {
    if (!sceneSize()) return;
    const image = document.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    const context = image.getContext('2d');
    if (!context) return;
    const source = paintScene();
    if (stage.dataset.background !== 'transparent') {
      context.fillStyle = getComputedStyle(stage).backgroundColor;
      context.fillRect(0, 0, image.width, image.height);
    }
    context.drawImage(source, 0, 0);
    const name = String(sceneSize() > 1 ? t('sceneFilename') : model?.spec.name || 'Live2D').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    image.toBlob(blob => {
      if (!blob) { toast(msg('exportFailed')); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${name || 'Live2D'}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
  }

  let activeKind: Kind = 'parameters';
  function fieldsKind(): Kind { return activeKind; }
  function setKind(kind: Kind) {
    activeKind = kind;
    for (const name of ['parameters', 'parts']) {
      button(`${name}-section`).setAttribute('aria-pressed', String(name === kind));
    }
  }
  function edits(kind = fieldsKind()) { return kind === 'parts' ? model?.partEdits : model?.parameterEdits; }

  function showFields() {
    const list = element('model-settings');
    const kind = fieldsKind();
    const wanted = input('model-filter').value.trim().toLowerCase();
    const assigned = edits(kind);
    visible = [];
    list.replaceChildren();
    list.style.removeProperty('--part-scroll-tail');
    element('part-box-controls').hidden = kind !== 'parts' || !model?.hasPartBoxes;
    inspectField();
    if (!model) return;
    const groups = new Map<string, { name: string | undefined; rows: HTMLElement[] }>();
    for (const field of model.getFields(kind)) {
      const info = display[kind]?.get(field.id);
      const groupName = display.groups?.get(info?.group ?? '')?.name || undefined;
      if (wanted && !`${field.id} ${info?.name ?? ''} ${groupName ?? t('ungrouped')}`.toLowerCase().includes(wanted)) continue;
      if (input('show-edited').checked && !assigned?.has(field.index)) continue;
      const key = info?.group ?? '';
      const group = groups.get(key) ?? { name: groupName, rows: [] };
      groups.set(key, group);
      group.rows.push(makeField(kind, field, info?.name || field.id));
    }
    for (const group of groups.values()) {
      const details = document.createElement('details');
      details.className = 'model-group';
      details.open = Boolean(wanted) || groups.size <= 1 || list.children.length === 0;
      const label = document.createElement('summary');
      localize(label, () => t('fieldCount', { group: group.name ?? t('ungrouped'), count: group.rows.length }));
      details.append(label, ...group.rows);
      list.append(details);
    }
    if (!groups.size) {
      const message = document.createElement('p');
      localize(message, msg('noMatchingFields'));
      list.append(message);
    }
    refreshFields();
  }

  function makeField(kind: Kind, field: Field, name: string) {
    const row = document.createElement('div');
    row.className = 'model-field';
    const caption = document.createElement('button');
    caption.className = 'field-caption';
    caption.textContent = name;
    caption.title = field.id;
    if (caption instanceof HTMLButtonElement && model) {
      const owner = model;
      caption.type = 'button';
      if (kind === 'parts') caption.dataset.partIndex = String(field.index);
      else caption.dataset.parameterIndex = String(field.index);
      const key = kind === 'parts' ? 'selectedPart' : 'selectedParameter';
      caption.setAttribute('aria-pressed', String(owner[key] === field.index));
      caption.onclick = () => {
        if (model !== owner) return;
        if (kind === 'parts') {
          const index = owner.selectedPart === field.index ? null : field.index;
          selectPart(index);
          if (index !== null) alignFieldRow(row);
        } else {
          owner[key] = owner[key] === field.index ? null : field.index;
          element('model-settings').querySelectorAll<HTMLButtonElement>('button[data-parameter-index]').forEach(option =>
            option.setAttribute('aria-pressed', String(option.dataset.parameterIndex === String(owner[key]))));
          inspectField();
        }
      };
    }
    const range = document.createElement('input');
    range.type = 'range';
    range.setAttribute('aria-label', name);
    const numeric = document.createElement('input');
    numeric.type = 'number';
    localize(numeric, msg('fieldValue', { name }), 'aria-label');
    localize(numeric, msg('fieldDefault', { value: formatValue(field.defaultValue) }), 'title');
    for (const control of [range, numeric]) {
      control.min = String(field.min);
      control.max = String(field.max);
      control.step = 'any';
      control.disabled = field.min >= field.max;
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'quiet';
    localize(reset, msg('resetField'));
    localize(reset, msg('resetFieldLabel', { name }), 'aria-label');
    const update = (control: HTMLInputElement) => {
      if (Number.isFinite(control.valueAsNumber)) {
        edits(kind)?.set(field.index, clamp(control.valueAsNumber, field.min, field.max));
      }
      refreshFields();
    };
    range.oninput = () => update(range);
    numeric.onchange = () => update(numeric);
    reset.onclick = () => {
      edits(kind)?.delete(field.index);
      if (input('show-edited').checked) showFields();
      else refreshFields();
    };
    visible.push({ field, range, number: numeric, reset });
    row.append(caption, range, numeric, reset);
    if (kind === 'parts' && model) addPartControls(row, model, field.index);
    return row;
  }

  function addPartControls(row: HTMLElement, owner: PlayerModel, index: number) {
    const actions = document.createElement('div');
    actions.className = 'part-actions';
    const solo = document.createElement('button');
    solo.type = 'button';
    solo.dataset.soloPart = String(index);
    solo.setAttribute('aria-pressed', String(owner.soloPart === index));
    localize(solo, msg('soloPart'));
    solo.onclick = () => {
      if (model !== owner) return;
      owner.soloPart = owner.soloPart === index ? null : index;
      if (owner.soloPart !== null) selectPart(index);
      element('model-settings').querySelectorAll<HTMLButtonElement>('button[data-solo-part]').forEach(option =>
        option.setAttribute('aria-pressed', String(option.dataset.soloPart === String(owner.soloPart))));
    };
    actions.append(solo);

    const details = document.createElement('details');
    details.className = 'part-details';
    const summary = document.createElement('summary');
    localize(summary, msg('viewPartDetails'));
    const body = document.createElement('div');
    details.append(summary, body);
    let opened = expandedPartDetails.get(owner);
    if (!opened) {
      opened = new Set<number>();
      expandedPartDetails.set(owner, opened);
    }
    details.open = opened.has(index);
    const refresh = () => {
      body.replaceChildren();
      const meshes = owner.getPartInspection(index);
      for (const mesh of meshes) {
        appendInspection(body, () => `${mesh.id} · ${t('drawOrder')} ${mesh.order} · ${t('resourceTexture')} ${mesh.texture}`);
        if (mesh.masks.length) appendInspection(body, () =>
          `${t(mesh.inverted ? 'invertedMasks' : 'clippingMasks')} ${mesh.masks.join(', ')}`);
        for (const value of mesh.userData) appendInspection(body, () => `${t('meshUserData')} · ${value}`);
      }
      if (!meshes.length) appendInspection(body, msg('noPartMeshes'));
    };
    if (details.open) refresh();
    details.ontoggle = () => {
      if (!details.isConnected) return;
      if (details.open) {
        opened.add(index);
        refresh();
      } else opened.delete(index);
    };
    row.append(actions, details);
  }

  function appendInspection(body: HTMLElement, text: Text) {
    const row = document.createElement('p');
    localize(row, text);
    body.append(row);
  }

  function alignFieldRow(row: HTMLElement) {
    const scroller = element('model-scroll');
    const list = element('model-settings');
    // Add enough scrollable space for rows near the end to align at the top.
    list.style.removeProperty('--part-scroll-tail');
    const top = Math.max(0, scroller.scrollTop + row.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
    const tail = Math.ceil(top + scroller.clientHeight - scroller.scrollHeight);
    if (tail > 0) list.style.setProperty('--part-scroll-tail', `${tail}px`);
    scroller.scrollTop = top;
  }

  function selectPart(index: number | null, reveal = false) {
    if (!model) return;
    model.selectedPart = index;
    const showSelection = reveal && !element('panel').hidden;
    if (showSelection && (fieldsKind() !== 'parts' || element('model-pane').hidden)) {
      setKind('parts');
      setTab('model');
    }
    const list = element('model-settings');
    if (showSelection && index !== null && !list.querySelector(`button[data-part-index="${index}"]`)) {
      input('model-filter').value = '';
      input('show-edited').checked = false;
      showFields();
    }
    const options = list.querySelectorAll<HTMLButtonElement>('button[data-part-index]');
    for (const option of options) {
      const selected = option.dataset.partIndex === String(index);
      option.setAttribute('aria-pressed', String(selected));
      if (selected && showSelection) {
        const group = option.closest('details');
        const row = option.closest<HTMLElement>('.model-field');
        if (group) group.open = true;
        if (row) alignFieldRow(row);
      }
    }
    inspectField();
  }

  function revealField(kind: Kind, id: string) {
    const field = model?.getFields(kind).find(field => field.id === id);
    if (!model || !field) return;
    if (kind === 'parts') model.selectedPart = field.index;
    else model.selectedParameter = field.index;
    setKind(kind);
    input('model-filter').value = '';
    input('show-edited').checked = false;
    setTab('model');

    const attribute = kind === 'parts' ? 'data-part-index' : 'data-parameter-index';
    const caption = element('model-settings').querySelector<HTMLButtonElement>(`button[${attribute}="${field.index}"]`);
    const group = caption?.closest('details');
    const row = caption?.closest<HTMLElement>('.model-field');
    if (group) group.open = true;
    if (row) alignFieldRow(row);
    caption?.focus({ preventScroll: true });
  }

  function inspectField() {
    const summary = element('model-inspection'), body = element('field-inspection');
    const parts = fieldsKind() === 'parts';
    const index = model?.selectedParameter;
    summary.hidden = parts || index == null;
    element('parameter-trace').hidden = summary.hidden;
    body.replaceChildren();
    if (!model || parts || index == null) return;
    const parameter = model.getParameterInspection(index);
    appendInspection(body, parameter.id);
    for (const link of parameter.links) appendInspection(body, () => `${link.group} · ${t(link.input ? 'physicsInput' : 'physicsOutput')}`);
    if (!parameter.links.length) appendInspection(body, msg('noPhysicsLinks'));
    parameterTrace.draw(model.parameterSamples, model.parameterEdits.has(index));
  }

  function refreshFields() {
    if (!model) return;
    const kind = fieldsKind();
    const assigned = edits(kind);
    button('reset-edits').disabled = !model.parameterEdits.size && !model.partEdits.size;
    for (const { field, range, number, reset } of visible) {
      if (range.closest('details:not([open])')) continue;
      const value = assigned?.get(field.index) ?? model.getValue(kind, field.index);
      range.valueAsNumber = value;
      if (number !== document.activeElement) number.value = formatValue(value);
      reset.disabled = !assigned?.has(field.index);
    }
  }

  function bind(next: PlayerModel | null, info?: any) {
    model = next;
    localVoice.bind(next);
    wave.bind(next ? sounds.get(next) : undefined);
    display = {
      parameters: labels(info?.Parameters),
      parts: labels(info?.Parts),
      groups: labels(info?.ParameterGroups)
    };
    const hasCaption = Boolean(model?.spec.triggers?.some(item => item.text) ||
      model?.spec.motions.some((group: any) => group.entries.some((entry: any) => entry.text)));
    showMotionText.disabled = !hasCaption;
    showMotionText.checked = hasCaption && captionsEnabled;
    element('caption-reason').hidden = hasCaption;
    showTrack();
    const hitboxReason = element('hitbox-reason');
    hitboxReason.hidden = !model || model.hasHitboxes;
    if (!model) {
      focusView(false);
      if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {});
      return;
    }
    input('loop').checked = model.loop;
    input('motion-fade').value = String(model.fadeSeconds ?? '');
    select('play-speed').value = String(model.speed).replace(/^0\./, '.');
    input('follow').checked = model.follow;
    input('tap-enabled').checked = model.allowTap;
    input('show-hitboxes').checked = model.showHitboxes;
    input('show-part-boxes').checked = model.showPartBoxes;
    input('blink-enabled').checked = model.blink;
    input('breath-enabled').checked = model.breath;
    input('physics-enabled').checked = model.physics;
    input('pose-enabled').checked = model.pose;
    input('auto-idle').checked = prefs(model).idle;
    input('audio-delay').valueAsNumber = model.audioDelay;
    input('motion-volume').valueAsNumber = prefs(model).volume;
    input('audio-lips').checked = prefs(model).lips;
    input('follow').disabled = !model.hasFollow;
    const groups = model.spec.motions;
    input('flick-enabled').disabled = !groups.some((group: any) => /^flick/i.test(group.name));
    input('flick-enabled').checked = model.flick;
    select('gesture-order').value = model.gestureMode;
    select('gesture-order').disabled = !groups.some((g: any) => /^(tap|flick)/i.test(g.name) && g.entries?.length > 1);
    input('tap-enabled').disabled = !groups.some((group: any) => /^tap/i.test(group.name));
    input('show-hitboxes').disabled = !model.hasHitboxes;
    localize(hitboxReason, model.hasHitboxes ? '' :
      msg(model.spec.hitAreas?.length ? 'hitboxNoDrawables' : 'hitboxNoAreas'));
    input('blink-enabled').disabled = !model.hasBlink;
    input('breath-enabled').disabled = !model.hasBreath;
    input('physics-enabled').disabled = !model.hasPhysics;
    input('pose-enabled').disabled = !model.hasPose;
    const hasIdle = model.spec.motions.some((group: any) => /^idle$/i.test(group.name));
    input('auto-idle').disabled = !hasIdle;
    const order = select('idle-order');
    const entries = idleEntries(model);
    order.hidden = entries.length < 2;
    order.disabled = !prefs(model).idle;
    order.querySelectorAll('[data-entry]').forEach(item => item.remove());
    entries.forEach((entry: { name: string }, index: number) => {
      const option = new Option(entry.name, String(index));
      option.dataset.entry = '';
      order.add(option);
    });
    order.value = model.idleOrder.mode;
    element('physics-forces').hidden = !model.hasPhysicsForces;
    element('lip-control').hidden = !model.lipIds.length && !model.hasMotionSync;
    localize(element('lip-control-label'), msg(model.hasMotionSync ? 'motionSync' : 'lipSync'));
    for (const kind of ['parameters', 'parts'] as const) filters[kind] = { search: '', edited: false, scroll: 0 };
    input('model-filter').value = '';
    input('show-edited').checked = false;
    for (const axis of ['gravity', 'wind'] as const) for (const direction of ['x', 'y'] as const) {
      input(`${axis}-${direction}`).valueAsNumber = model.getForce(axis, direction);
    }
    updateView();
    if (!element('model-pane').hidden) showFields();
  }

  function setForces(reset = false) {
    for (const axis of ['gravity', 'wind'] as const) for (const direction of ['x', 'y'] as const) {
      const field = input(`${axis}-${direction}`);
      const defaultValue = axis === 'gravity' && direction === 'y' ? -1 : 0;
      const value = reset || !Number.isFinite(field.valueAsNumber) ? defaultValue : clamp(field.valueAsNumber, -3, 3);
      field.valueAsNumber = value;
      model?.setForce(axis, direction, value);
    }
  }

  function resetView() {
    if (!model) return;
    model.reset();
    model.rotation = 0;
    model.flipX = model.flipY = false;
    model.opacity = 1;
    select('background').value = 'default';
    setBackground();
    updateView();
  }

  function setTab(tab: string) {
    for (const name of ['play', 'view', 'interaction', 'model', 'inspect']) {
      element(`${name}-pane`).hidden = name !== tab;
      button(`${name}-tab`).setAttribute('aria-pressed', String(name === tab));
    }
    if (tab === 'model') showFields();
    if (tab === 'view') updateView();
    if (tab === 'play') motionCurves.update(model?.track ?? null);
    if (tab === 'interaction' || tab === 'inspect') inspectAudio();
  }
  function audioStatus(available: boolean, reason?: MessageKey) {
    const toggle = input('motion-sound');
    toggle.disabled = !available;
    toggle.checked = Boolean(model && available && !prefs(model).mute);
    element('audio-controls').hidden = !available;
    for (const id of ['audio-reason', 'load-audio-status']) {
      const status = element(id);
      status.hidden = !reason;
      localize(status, reason ? msg(reason) : '');
    }
  }
  for (const group of document.querySelectorAll('.panel-sections:not(#model-kind)')) {
    const tabs = group.querySelectorAll('button');
    for (const tab of tabs) tab.onclick = () => {
      for (const item of tabs) {
        item.setAttribute('aria-pressed', String(item === tab));
        element(item.getAttribute('aria-controls')!).hidden = item !== tab;
      }
    };
  }
  for (const tab of ['play', 'view', 'interaction', 'model', 'inspect']) button(`${tab}-tab`).onclick = () => setTab(tab);
  button('pause').onclick = () => {
    if (!model) return;
    const track = model.track;
    if (track && track.time >= track.duration) {
      model.seek(0);
      setPause(false);
    } else setPause(!model.paused);
  };
  button('restart-motion').onclick = () => { model?.seek(0); setPause(false); };
  button('stop-motion').onclick = stopTrack;
  input('timeline').oninput = () => {
    seekTo(input('timeline').valueAsNumber);
  };
  button('seek-exact').onclick = () => seekTo(input('seek-seconds').valueAsNumber);
  for (const [control, direction] of [['previous-frame', -1], ['next-frame', 1]] as const) {
    button(control).onclick = () => {
      const track = model?.track;
      if (track) seekTo((Math.round(track.time * track.fps) + direction) / track.fps);
    };
  }
  button('apply-range').onclick = () => {
    if (!model?.setInterval(input('loop-from').valueAsNumber, input('loop-to').valueAsNumber)) {
      toast(msg('invalidLoopInterval'));
      return;
    }
    setPause(false);
  };
  button('clear-range').onclick = () => { model?.clearInterval(); transport(); };
  input('loop').onchange = () => model?.setLoop(input('loop').checked);
  input('motion-fade').onchange = () => {
    if (!model) return;
    const field = input('motion-fade');
    model.fadeSeconds = field.value ? Math.max(0, Math.min(60, field.valueAsNumber)) : undefined;
    field.value = String(model.fadeSeconds ?? '');
  };
  select('play-speed').onchange = () => {
    if (!model) return;
    model.speed = Number(select('play-speed').value);
    applyAudio(model);
  };
  input('audio-delay').onchange = () => {
    if (!model) return;
    const delay = input('audio-delay');
    model.audioDelay = Math.min(10000, Math.max(-10000, delay.valueAsNumber || 0));
    delay.valueAsNumber = model.audioDelay;
    syncAudio(model, true);
  };
  for (const name of ['motion-sound', 'motion-volume', 'audio-lips']) input(name).oninput = () => {
    if (!model) return;
    Object.assign(prefs(model), { mute: !input('motion-sound').checked,
      volume: input('motion-volume').valueAsNumber, lips: input('audio-lips').checked });
    applyAudio(model);
  };
  select('idle-order').onchange = () => {
    if (!model) return;
    model.idleOrder.reset(select('idle-order').value);
    if (!model.track || model.track.idle) selectIdle();
  };
  input('auto-idle').onchange = () => {
    if (!model) return;
    prefs(model).idle = input('auto-idle').checked;
    select('idle-order').disabled = !prefs(model).idle;
    if (prefs(model).idle && !model.track) selectIdle();
    else if (!prefs(model).idle && model.track?.idle) stopTrack();
  };
  input('follow').onchange = () => {
    if (!model) return;
    model.follow = input('follow').checked;
    if (!model.follow) model.lookAt(0, 0);
  };
  select('gesture-order').onchange = () => { if (model) model.gestureMode = select('gesture-order').value; };
  input('flick-enabled').onchange = () => { if (model) model.flick = input('flick-enabled').checked; };
  input('tap-enabled').onchange = () => { if (model) model.allowTap = input('tap-enabled').checked; };
  input('show-hitboxes').onchange = () => { if (model) model.showHitboxes = input('show-hitboxes').checked; };
  input('show-part-boxes').onchange = () => { if (model) model.showPartBoxes = input('show-part-boxes').checked; };
  input('blink-enabled').onchange = () => { if (model) model.blink = input('blink-enabled').checked; };
  input('breath-enabled').onchange = () => { if (model) model.breath = input('breath-enabled').checked; };
  input('physics-enabled').onchange = () => { if (model) model.physics = input('physics-enabled').checked; };
  input('pose-enabled').onchange = () => { if (model) model.pose = input('pose-enabled').checked; };
  for (const name of ['gravity-x', 'gravity-y', 'wind-x', 'wind-y']) input(name).onchange = () => setForces();
  button('reset-forces').onclick = () => setForces(true);
  input('view-zoom').oninput = () => {
    if (model) model.zoomAt(0, 0, input('view-zoom').valueAsNumber / (100 * model.zoom));
    updateView();
  };
  input('rotation').oninput = () => { if (model) model.rotation = input('rotation').valueAsNumber; updateView(); };
  input('flip-x').onchange = () => { if (model) model.flipX = input('flip-x').checked; };
  input('flip-y').onchange = () => { if (model) model.flipY = input('flip-y').checked; };
  input('model-opacity').oninput = () => {
    if (model) model.opacity = input('model-opacity').valueAsNumber / 100;
    updateView();
  };
  select('background').onchange = setBackground;
  input('background-color').oninput = setBackground;
  button('reset-view').onclick = resetView;
  button('snapshot').onclick = snapshot;
  let hideTimer = 0;
  function wakeStage() {
    clearTimeout(hideTimer);
    delete stage.dataset.resting;
    if (workspace.dataset.focusView !== 'true' && document.fullscreenElement !== stage) return;
    hideTimer = window.setTimeout(() => {
      if (!element('stage-tools').matches(':hover')) stage.dataset.resting = 'true';
    }, 2400);
  }
  for (const event of ['pointermove', 'pointerdown', 'focusin']) stage.addEventListener(event, wakeStage);
  document.addEventListener('keydown', wakeStage);
  document.addEventListener('fullscreenchange', wakeStage);
  function focusView(active: boolean) {
    workspace.dataset.focusView = String(active);
    wakeStage();
    button('exit-focus').hidden = !active && !document.fullscreenElement;
    if (active) button('exit-focus').focus();
  }
  shortcuts(() => isPreviewVisible() && !model?.previewPose ? model : null, seekTo, focusView);
  button('fullscreen').onclick = () => {
    if (!document.fullscreenEnabled) focusView(true);
    else void stage.requestFullscreen().catch(() => focusView(true));
  };
  button('exit-focus').onclick = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else { focusView(false); button('fullscreen').focus(); }
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && workspace.dataset.focusView === 'true') focusView(false);
  });
  document.addEventListener('fullscreenchange', () => {
    button('exit-focus').hidden = !document.fullscreenElement && workspace.dataset.focusView !== 'true';
  });
  document.addEventListener('visibilitychange', () => {
    for (const owner of sounds.keys()) syncAudio(owner, true);
  });
  button('capture-scene').onclick = snapshot;
  input('model-filter').oninput = showFields;
  const filters = {
    parameters: { search: '', edited: false, scroll: 0 },
    parts: { search: '', edited: false, scroll: 0 }
  };
  for (const kind of ['parameters', 'parts'] as const) button(`${kind}-section`).onclick = () => {
    if (activeKind === kind) return;
    const search = input('model-filter'), edited = input('show-edited'), list = element('model-scroll');
    filters[activeKind] = { search: search.value, edited: edited.checked, scroll: list.scrollTop };
    setKind(kind);
    search.value = filters[kind].search;
    edited.checked = filters[kind].edited;
    showFields();
    list.scrollTop = filters[kind].scroll;
  };
  input('show-edited').onchange = showFields;
  button('reset-edits').onclick = () => {
    model?.parameterEdits.clear();
    model?.partEdits.clear();
    showFields();
  };

  return {
    bind, started, setAudio, activateAudio, setPause, resetAudio, selectPart, revealField, audioStatus,
    syncPlayback() {
      for (const owner of sounds.keys()) syncAudio(owner);
      syncCaption();
    },
    idle: (owner: PlayerModel) => prefs(owner).idle,
    tick(time: number) {
      for (const owner of sounds.keys()) syncAudio(owner);
      localVoice.tick();
      if (!model || time - lastRefresh < 100) return;
      lastRefresh = time;
      wave.tick();
      syncCaption();
      updateView();
      if (!element('play-pane').hidden) transport();
      if (!element('model-pane').hidden && !element('panel').hidden) {
        refreshFields();
        const parameter = model.selectedParameter;
        if (!element('parameter-trace').hidden && parameter !== null) {
          parameterTrace.draw(model.parameterSamples, model.parameterEdits.has(parameter));
        }
      }
    }
  };
}
