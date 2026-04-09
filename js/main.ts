import initWasm, { DoublePendulum } from './wasm/rust_sim.js';

type Mode = 'single' | 'map';
type SliderKey =
  | 'm1'
  | 'm2'
  | 'l1'
  | 'l2'
  | 'theta1'
  | 'theta2'
  | 'omega1'
  | 'omega2';
type MetricKey = 'map-iterations' | 'map-progress';

interface SimulationParams {
  m1: number;
  m2: number;
  l1: number;
  l2: number;
  theta1: number;
  theta2: number;
  omega1: number;
  omega2: number;
  g: number;
}

interface StateVector {
  theta1: number;
  theta2: number;
  omega1: number;
  omega2: number;
}

interface CanvasPoint {
  x: number;
  y: number;
}

interface CanvasSpace {
  origin: CanvasPoint;
  scale: number;
}

interface StabilityResult {
  isStable: boolean;
  instabilityTime: number; // время до потери стабильности (в секундах)
  maxAngle: number; // максимальный достигнутый угол
}

interface PendulumSimulationState {
  pendulum: DoublePendulum;
  initialEnergy: number;
  simulationTime: number;
  isComplete: boolean;
  result?: StabilityResult;
}

interface ControlButtons {
  start: HTMLButtonElement | null;
  stop: HTMLButtonElement | null;
  reset: HTMLButtonElement | null;
  restartMap: HTMLButtonElement | null;
}

const DEG_TO_RAD = Math.PI / 180;
const DEFAULT_G = 9.81;
const MAX_FRAME_DELTA = 1 / 24;
const MASS_RADIUS_BASE = 10;

const COLORS = {
  background: '#04050f',
  rod: '#f1f5ff',
  mass1: '#ff6b6b',
  mass2: '#6c5ce7',
  trail: 'rgba(111, 255, 176, 0.7)',
};

function getStabilityColor(result: StabilityResult | undefined): string {
  if (!result || result.isStable) {
    return '#ffffff'; // белый для стабильных
  }

  // Для нестабильных: оттенки синего от белого до черного
  // Чем быстрее становится нестабильным, тем темнее синий
  const maxTime = 10; // максимальное время симуляции в секундах
  const intensity = Math.min(result.instabilityTime / maxTime, 1);
  const blueValue = Math.floor(255 * (1 - intensity));

  return `rgb(${blueValue}, ${blueValue}, 255)`;
}

function mapZoomIn(): void {
  mapZoomIndex = (mapZoomIndex + 1) % ZOOM_LEVELS.length;
  mapZoom = ZOOM_LEVELS[mapZoomIndex];
  emitLog('info', `Map zoomed in to ${mapZoom}x`);
  updateZoomButton();
  renderScene();
}

function mapZoomOut(): void {
  mapZoomIndex = (mapZoomIndex - 1 + ZOOM_LEVELS.length) % ZOOM_LEVELS.length;
  mapZoom = ZOOM_LEVELS[mapZoomIndex];
  emitLog('info', `Map zoomed out to ${mapZoom}x`);
  updateZoomButton();
  renderScene();
}

function resetMapView(): void {
  mapZoomIndex = DEFAULT_ZOOM_INDEX;
  mapZoom = ZOOM_LEVELS[mapZoomIndex];
  mapOffsetX = 0;
  mapOffsetY = 0;
  // Сбрасываем карту при сбросе вида
  simulationStates = null;
  cancelMapComputation();
  completedPendulums = 0;
  totalPendulums = 0;
  mapProgressLog.length = 0;
  updateDebugDownloadButtons();
  if (mode === 'map') {
    void restartMapComputation();
  }
  renderScene();
}

function handleMapRightClick(event: MouseEvent): void {
  if (mode !== 'map' || !ctx || !canvas) return;

  event.preventDefault(); // Предотвращаем контекстное меню

  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const angles = mapPointToAngles(x, y);
  activatePendulumFromMapSelection(angles.theta1, angles.theta2, { autoStart: true });
}

function handleMapMouseDown(event: MouseEvent): void {
  if (mode !== 'map' || !canvas || event.button !== 0) return; // Только ЛКМ

  isDraggingMap = true;
  mapDragMoved = false;
  const rect = canvas.getBoundingClientRect();
  dragStartX = event.clientX - rect.left;
  dragStartY = event.clientY - rect.top;
  dragStartOffsetX = mapOffsetX;
  dragStartOffsetY = mapOffsetY;
  
  canvas.style.cursor = 'grabbing';
}

function handleMapMouseMove(event: MouseEvent): void {
  if (mode !== 'map' || !canvas || !isDraggingMap) return;

  const rect = canvas.getBoundingClientRect();
  const currentX = event.clientX - rect.left;
  const currentY = event.clientY - rect.top;

  const deltaX = currentX - dragStartX;
  const deltaY = currentY - dragStartY;
  if (Math.abs(deltaX) > 2 || Math.abs(deltaY) > 2) {
    mapDragMoved = true;
  }

  mapOffsetX = dragStartOffsetX + deltaX;
  mapOffsetY = dragStartOffsetY + deltaY;

  renderScene();
}

function handleMapMouseUp(event: MouseEvent): void {
  if (mode !== 'map' || !canvas) return;

  if (event.button === 0) { // ЛКМ
    isDraggingMap = false;
    canvas.style.cursor = 'grab';
  }
}

function handleMapMouseLeave(): void {
  if (mode !== 'map' || !canvas) return;

  isDraggingMap = false;
  canvas.style.cursor = 'grab';
}

function handleMapClick(event: MouseEvent): void {
  if (mode !== 'map' || !canvas) return;
  // Игнорируем клик, если был drag
  if (mapDragMoved) {
    mapDragMoved = false;
    return;
  }

  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const angles = mapPointToAngles(x, y);
  activatePendulumFromMapSelection(angles.theta1, angles.theta2, { autoStart: true });
}

const TRAIL_LIMIT: Record<Mode, number> = {
  single: 2000, // Увеличиваем для лучшей видимости траектории
  map: 4000,
};

const SLIDER_META: Record<SliderKey, { decimals: number; isAngle?: boolean }> = {
  m1: { decimals: 2 },
  m2: { decimals: 2 },
  l1: { decimals: 2 },
  l2: { decimals: 2 },
  theta1: { decimals: 0, isAngle: true },
  theta2: { decimals: 0, isAngle: true },
  omega1: { decimals: 2 },
  omega2: { decimals: 2 },
};

const METRIC_KEYS: MetricKey[] = ['map-iterations', 'map-progress'];
const MAX_PENDULUM_LENGTH = 6;
const ZOOM_LEVELS: number[] = [0.5, 1, 2];
const DEFAULT_ZOOM_INDEX = Math.max(ZOOM_LEVELS.indexOf(1), 0);
const MAP_RESOLUTION_OPTIONS = [2, 3, 4, 6, 9, 12];
const DEFAULT_MAP_RESOLUTION_INDEX = Math.max(MAP_RESOLUTION_OPTIONS.indexOf(4), 0);

let params: SimulationParams = {
  m1: 1.0,
  m2: 1.0,
  l1: 1.0,
  l2: 1.0,
  theta1: 45 * DEG_TO_RAD,
  theta2: -30 * DEG_TO_RAD,
  omega1: 0,
  omega2: 0,
  g: DEFAULT_G,
};

const sliderInputs = new Map<SliderKey, HTMLInputElement>();
const sliderValueInputs = new Map<SliderKey, HTMLInputElement>();
const metricOutputs = new Map<MetricKey, HTMLElement>();
const RESET_REQUIRING_KEYS = new Set<SliderKey>(['theta1', 'theta2', 'l1', 'l2', 'omega1', 'omega2']);

let pendulum: DoublePendulum | null = null;
let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let canvasWidth = 0;
let canvasHeight = 0;
let animationFrameId: number | null = null;
let lastFrameTimestamp: number | null = null;
let pendingParameterSync = false;
let pendingStateReset = false;
let mode: Mode = 'single';
let isRunning = false;
let controls: ControlButtons = { start: null, stop: null, reset: null, restartMap: null };
let modeButtons: NodeListOf<HTMLButtonElement> | null = null;
let zoomButton: HTMLButtonElement | null = null;
let zoomLevelIndex = DEFAULT_ZOOM_INDEX;

// Карта состояний симуляции: theta1 -> theta2 -> состояние симуляции
let simulationStates: Map<number, Map<number, PendulumSimulationState>> | null = null;
let isComputingMap = false;
let mapComputationPromise: Promise<void> | null = null;
let simulationStep = 0; // счетчик итераций
let totalPendulums = 0; // общее количество маятников на карте
let completedPendulums = 0; // количество завершенных маятников симуляции
let mapZoomIndex = DEFAULT_ZOOM_INDEX;
let mapZoom = ZOOM_LEVELS[mapZoomIndex];
let mapOffsetX = 0;
let mapOffsetY = 0;
let mapComputationController: AbortController | null = null;
let isDraggingMap = false;
let dragStartX = 0;
let dragStartY = 0;
let dragStartOffsetX = 0;
let dragStartOffsetY = 0;
let mapDragMoved = false;
let progressDownloadButton: HTMLButtonElement | null = null;
let mapImageDownloadButton: HTMLButtonElement | null = null;
let fastRenderButton: HTMLButtonElement | null = null;
let mapResolutionSlider: HTMLInputElement | null = null;
let mapResolutionLabel: HTMLElement | null = null;
let mapResolutionIndex = DEFAULT_MAP_RESOLUTION_INDEX;
let mapResolutionDeg = MAP_RESOLUTION_OPTIONS[mapResolutionIndex] ?? 4;
const mapProgressLog: Array<{ iteration: number; percent: number }> = [];
let fastRenderMode = false;
let mapRenderFrameScheduled = false;

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LOG_SCOPE = '[DoublePendulum]';
const LOG_TOGGLE_STORAGE_KEY = 'double-pendulum-debug';

const LOG_LEVELS_ENABLED: Record<LogLevel, boolean> = (() => {
  let debugEnabled = true;
  if (typeof window !== 'undefined') {
    try {
      const stored =
        window.sessionStorage?.getItem(LOG_TOGGLE_STORAGE_KEY) ??
        window.localStorage?.getItem(LOG_TOGGLE_STORAGE_KEY);
      if (stored?.toLowerCase() === 'off') {
        debugEnabled = false;
      }
    } catch {
      // Access to storage can fail (e.g. privacy mode); default to verbose logging.
      debugEnabled = true;
    }
  }
  return {
    debug: debugEnabled,
    info: true,
    warn: true,
    error: true,
  };
})();

function emitLog(level: LogLevel, message: string, payload?: unknown): void {
  if (!LOG_LEVELS_ENABLED[level]) {
    return;
  }
  const logger = (console[level] as typeof console.log | undefined) ?? console.log;
  const entry = `${LOG_SCOPE} ${message}`;
  if (payload !== undefined) {
    logger.call(console, entry, payload);
  } else {
    logger.call(console, entry);
  }
}

const diagnosticsState = {
  wasmInitAttempts: 0,
};

function configureCanvas(): void {
  if (!canvas || !ctx) {
    return;
  }

  const ratio = window.devicePixelRatio ?? 1;
  const width = canvas.clientWidth || canvas.width;
  const height = canvas.clientHeight || canvas.height;
  canvasWidth = width || canvas.width;
  canvasHeight = height || canvas.height;

  const displayWidth = Math.round(canvasWidth * ratio);
  const displayHeight = Math.round(canvasHeight * ratio);

  if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
    canvas.width = displayWidth;
    canvas.height = displayHeight;
  }

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function registerControls(): void {
  controls = {
    start: document.querySelector<HTMLButtonElement>('[data-action="start"]'),
    stop: document.querySelector<HTMLButtonElement>('[data-action="stop"]'),
    reset: document.querySelector<HTMLButtonElement>('[data-action="reset-trace"]'),
    restartMap: document.querySelector<HTMLButtonElement>('[data-action="restart-map"]'),
  };
  emitLog('debug', 'Controls registered', {
    hasStart: Boolean(controls.start),
    hasStop: Boolean(controls.stop),
    hasReset: Boolean(controls.reset),
    hasRestartMap: Boolean(controls.restartMap),
  });

  controls.start?.addEventListener('click', () => startSimulation());
  controls.stop?.addEventListener('click', () => stopSimulation());
  controls.reset?.addEventListener('click', () => {
    // Для одиночного маятника: очищаем траекторию
    pendulum?.clear_trajectory();
  });
  controls.restartMap?.addEventListener('click', () => {
    // Для карты: полностью перезапускаем вычисление с нуля
    void restartMapComputation();
  });
}

function registerModeSwitcher(): void {
  modeButtons = document.querySelectorAll<HTMLButtonElement>('[data-mode]');
  modeButtons.forEach((button) => {
    button.addEventListener('click', async () => {
      const targetMode = (button.dataset.mode as Mode | undefined) ?? 'single';
      await setMode(targetMode);
    });
  });
  updateModeButtons();
}

function getCurrentZoom(): number {
  return ZOOM_LEVELS[zoomLevelIndex] ?? 1;
}

function updateZoomButton(): void {
  if (!zoomButton) {
    return;
  }
  const zoom = mode === 'map' ? mapZoom : getCurrentZoom();
  const label = Number.isInteger(zoom) ? zoom.toFixed(0) : zoom.toFixed(1);
  zoomButton.textContent = `x${label}`;
  zoomButton.setAttribute('aria-label', `Zoom x${label}`);
}

function cycleZoom(): void {
  zoomLevelIndex = (zoomLevelIndex + 1) % ZOOM_LEVELS.length;
  emitLog('info', 'Zoom level changed', { zoom: getCurrentZoom() });
  updateZoomButton();
  renderScene();
}

function registerZoomControl(): void {
  zoomButton = document.querySelector<HTMLButtonElement>('[data-action="zoom"]');
  if (!zoomButton) {
    emitLog('warn', 'Zoom control button not found in DOM');
    return;
  }
  zoomButton.addEventListener('click', () => {
    if (mode === 'map') {
      mapZoomIn();
    } else {
      cycleZoom();
    }
  });
  updateZoomButton();
}

function registerMetricOutputs(): void {
  METRIC_KEYS.forEach((key) => {
    const node = document.querySelector<HTMLElement>(`[data-metric="${key}"]`);
    if (node) {
      metricOutputs.set(key, node);
    }
  });
}

function registerDebugPanel(): void {
  progressDownloadButton = document.querySelector<HTMLButtonElement>('[data-action="download-progress"]');
  if (progressDownloadButton) {
    progressDownloadButton.addEventListener('click', () => downloadMapProgress());
  }
  mapImageDownloadButton = document.querySelector<HTMLButtonElement>('[data-action="download-map-image"]');
  if (mapImageDownloadButton) {
    mapImageDownloadButton.addEventListener('click', () => downloadMapImage());
  }
  fastRenderButton = document.querySelector<HTMLButtonElement>('[data-action="toggle-fast-render"]');
  if (fastRenderButton) {
    fastRenderButton.addEventListener('click', () => toggleFastRenderMode());
  }
  updateDebugDownloadButtons();
}

function registerMapSettings(): void {
  mapResolutionSlider = document.querySelector<HTMLInputElement>('[data-element="map-resolution-slider"]');
  mapResolutionLabel = document.querySelector<HTMLElement>('[data-element="map-resolution-label"]');

  if (!mapResolutionSlider) {
    return;
  }

  mapResolutionSlider.min = '0';
  mapResolutionSlider.max = (MAP_RESOLUTION_OPTIONS.length - 1).toString();
  mapResolutionSlider.step = '1';
  mapResolutionSlider.value = mapResolutionIndex.toString();
  updateMapResolutionLabel();

  mapResolutionSlider.addEventListener('input', () => {
    const nextIndex = Number.parseInt(mapResolutionSlider?.value ?? `${mapResolutionIndex}`, 10);
    applyMapResolutionIndex(nextIndex);
  });
}

function updateDebugDownloadButtons(): void {
  const hasLog = mapProgressLog.length > 0;
  progressDownloadButton?.toggleAttribute('disabled', !hasLog);

  const hasMap =
    mode === 'map' &&
    !!canvas &&
    ((simulationStates !== null && simulationStates.size > 0) || isComputingMap);
  mapImageDownloadButton?.toggleAttribute('disabled', !hasMap);
  updateFastRenderButton();
}

function computeMapProgressPercent(): number {
  if (totalPendulums <= 0) {
    return 0;
  }
  return Math.round((completedPendulums / totalPendulums) * 100);
}

function downloadMapProgress(): void {
  if (mapProgressLog.length === 0) {
    return;
  }
  const header = 'iteration\tpercent';
  const body = mapProgressLog.map((entry) => `${entry.iteration}\t${entry.percent}`).join('\n');
  const blob = new Blob([`${header}\n${body}`], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'map-progress.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function updateFastRenderButton(): void {
  if (!fastRenderButton) {
    return;
  }
  fastRenderButton.textContent = fastRenderMode ? 'Обычная отрисовка' : 'Ускорить итерации';
  fastRenderButton.classList.toggle('is-active', fastRenderMode);
  fastRenderButton.toggleAttribute('disabled', mode !== 'map');
}

function toggleFastRenderMode(): void {
  fastRenderMode = !fastRenderMode;
  emitLog('info', `Fast render mode ${fastRenderMode ? 'enabled' : 'disabled'}`);
  updateFastRenderButton();
  if (fastRenderMode) {
    // Render latest computed state immediately when turning on
    if (fastRenderMode) {
      queueMapRenderAndMetrics();
    } else {
      renderScene();
      updateMetrics();
    }
  }
}

function downloadMapImage(): void {
  if (!canvas || mode !== 'map') {
    return;
  }
  // Ensure latest frame is rendered before export
  renderScene();
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = 'stability-map.png';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function updateMapResolutionLabel(): void {
  if (!mapResolutionLabel) {
    return;
  }
  const cells = Math.round(360 / mapResolutionDeg);
  mapResolutionLabel.textContent = `${mapResolutionDeg}° (${cells}x${cells})`;
}

function applyMapResolutionIndex(nextIndex: number): void {
  const clamped = Math.min(Math.max(Number.isFinite(nextIndex) ? nextIndex : mapResolutionIndex, 0), MAP_RESOLUTION_OPTIONS.length - 1);
  mapResolutionIndex = clamped;
  mapResolutionDeg = MAP_RESOLUTION_OPTIONS[mapResolutionIndex] ?? mapResolutionDeg;
  if (mapResolutionSlider && mapResolutionSlider.value !== clamped.toString()) {
    mapResolutionSlider.value = clamped.toString();
  }
  updateMapResolutionLabel();

  // Сброс текущих данных карты
  simulationStates = null;
  cancelMapComputation();
  completedPendulums = 0;
  totalPendulums = 0;
  mapProgressLog.length = 0;
  updateDebugDownloadButtons();
  updateMetrics();
  updateControlButtons();
  if (mode === 'map') {
    void restartMapComputation();
  }
}

function bootstrapSliders(): void {
  const inputs = document.querySelectorAll<HTMLInputElement>('input[data-param]');
  inputs.forEach((input) => {
    const key = input.dataset.param as SliderKey | undefined;
    if (!key) {
      return;
    }

    sliderInputs.set(key, input);

    const host = input.closest<HTMLElement>('[data-control]');
    const valueInput = host?.querySelector<HTMLInputElement>(`input[data-value="${key}"]`);
    if (valueInput) {
      sliderValueInputs.set(key, valueInput);
      valueInput.addEventListener('input', () => handleValueInputChange(key, valueInput, { commit: false }));
      valueInput.addEventListener('change', () => handleValueInputChange(key, valueInput, { commit: true }));
    }

    const handleChange = () => handleSliderChange(key, input);
    input.addEventListener('input', handleChange);
    input.addEventListener('change', handleChange);
  });

  sliderInputs.forEach((input, key) => {
    const numericValue = Number.parseFloat(input.value);
    if (!Number.isFinite(numericValue)) {
      return;
    }
    applySliderValueToParams(key, numericValue, { queue: false });
    updateSliderDisplay(key, numericValue);
  });
}

function handleSliderChange(key: SliderKey, input: HTMLInputElement): void {
  const numericValue = Number.parseFloat(input.value);
  if (!Number.isFinite(numericValue)) {
    return;
  }

  const normalizedValue = clampValueToRange(key, numericValue);
  const requiresReset = RESET_REQUIRING_KEYS.has(key);
  applySliderValueToParams(key, normalizedValue, { queue: true, forceReset: requiresReset });
  updateSliderDisplay(key, normalizedValue);
}

function handleValueInputChange(
  key: SliderKey,
  input: HTMLInputElement,
  options: { commit: boolean },
): void {
  const rawValue = input.value.trim();
  if (rawValue === '' || rawValue === '-' || rawValue === '.' || rawValue === '-.') {
    if (options.commit) {
      const fallback = sliderInputs.get(key);
      const fallbackValue = fallback ? Number.parseFloat(fallback.value) : Number.NaN;
      if (Number.isFinite(fallbackValue)) {
        updateSliderDisplay(key, fallbackValue);
      }
    }
    return;
  }

  const numericValue = Number.parseFloat(rawValue);
  if (!Number.isFinite(numericValue)) {
    if (options.commit) {
      const fallback = sliderInputs.get(key);
      const fallbackValue = fallback ? Number.parseFloat(fallback.value) : Number.NaN;
      if (Number.isFinite(fallbackValue)) {
        updateSliderDisplay(key, fallbackValue);
      }
    }
    return;
  }

  const normalizedValue = clampValueToRange(key, numericValue);
  const requiresReset = RESET_REQUIRING_KEYS.has(key);
  applySliderValueToParams(key, normalizedValue, { queue: true, forceReset: requiresReset });
  updateSliderDisplay(key, normalizedValue, { skipValueInput: !options.commit });
}

function updateSliderDisplay(key: SliderKey, value: number, options?: { skipValueInput?: boolean }): void {
  const slider = sliderInputs.get(key);
  if (slider) {
    slider.value = value.toString();
  }

  if (options?.skipValueInput) {
    return;
  }

  const valueInput = sliderValueInputs.get(key);
  if (!valueInput) {
    return;
  }
  const meta = SLIDER_META[key];
  const decimals = meta?.decimals ?? 2;
  valueInput.value = value.toFixed(decimals);
}

function clampValueToRange(key: SliderKey, value: number): number {
  const slider = sliderInputs.get(key);
  if (!slider) {
    return value;
  }

  let next = value;
  const min = Number.parseFloat(slider.min);
  const max = Number.parseFloat(slider.max);

  if (Number.isFinite(min)) {
    next = Math.max(next, min);
  }
  if (Number.isFinite(max)) {
    next = Math.min(next, max);
  }

  const step = Number.parseFloat(slider.step);
  if (Number.isFinite(step) && step > 0) {
    const offset = Number.isFinite(min) ? min : 0;
    const steps = Math.round((next - offset) / step);
    next = steps * step + offset;
  }

  if (Number.isFinite(min)) {
    next = Math.max(next, min);
  }
  if (Number.isFinite(max)) {
    next = Math.min(next, max);
  }

  return Number(next.toFixed(6));
}

function applySliderValueToParams(
  key: SliderKey,
  value: number,
  options: { queue: boolean; forceReset?: boolean },
): void {
  const oldParams = { ...params };

  switch (key) {
    case 'm1':
      params = { ...params, m1: value };
      break;
    case 'm2':
      params = { ...params, m2: value };
      break;
    case 'l1':
      params = { ...params, l1: value };
      break;
    case 'l2':
      params = { ...params, l2: value };
      break;
    case 'theta1':
      params = { ...params, theta1: value * DEG_TO_RAD, omega1: 0 };
      break;
    case 'theta2':
      params = { ...params, theta2: value * DEG_TO_RAD, omega2: 0 };
      break;
    case 'omega1':
      params = { ...params, omega1: value };
      break;
    case 'omega2':
      params = { ...params, omega2: value };
      break;
  }

  // Проверяем, изменились ли параметры, влияющие на стабильность
  const stabilityParamsChanged = (
    oldParams.m1 !== params.m1 ||
    oldParams.m2 !== params.m2 ||
    oldParams.l1 !== params.l1 ||
    oldParams.l2 !== params.l2 ||
    oldParams.g !== params.g
  );

  if (stabilityParamsChanged && mode === 'map') {
    simulationStates = null; // Сбрасываем состояния симуляции
    void restartMapComputation();
  }

  if (options.queue) {
    queueParameterSync(options.forceReset ?? false);
  }
}

function queueParameterSync(resetState: boolean): void {
  pendingParameterSync = true;
  if (resetState) {
    pendingStateReset = true;
  }
  emitLog('debug', 'Parameter sync queued', { resetState });
}

function flushParameterChanges(): void {
  if (!pendulum || !pendingParameterSync) {
    return;
  }

  emitLog('debug', 'Flushing parameter changes to WASM', {
    params,
    resetState: pendingStateReset,
  });

  try {
    pendulum.update_parameters(params.m1, params.m2, params.l1, params.l2, params.g);
  } catch (error) {
    emitLog('error', 'Failed to update WASM parameters', error);
    pendingParameterSync = false;
    throw error;
  }

  if (pendingStateReset) {
    try {
      pendulum.set_state(params.theta1, params.theta2, params.omega1, params.omega2);
      pendulum.clear_trajectory();
      emitLog('info', 'Simulation state reset after parameter change');
    } catch (error) {
      emitLog('error', 'Failed to reset pendulum state', error);
      throw error;
    }
    pendingStateReset = false;
  }

  pendingParameterSync = false;
  emitLog('debug', 'Parameter changes applied');
}

function startSimulation(): void {
  if (mode === 'map') {
    // Для карты запускаем вычисление карты
    if (isComputingMap) {
      emitLog('debug', 'Map computation already running');
      return;
    }
    emitLog('info', 'Starting map computation');
    ensureStabilityMap();
    updateControlButtons();
    return;
  }

  // Для одиночного маятника
  if (!pendulum || !ctx) {
    emitLog('warn', 'Start requested but simulation is not ready', {
      hasPendulum: Boolean(pendulum),
      hasContext: Boolean(ctx),
    });
    return;
  }
  if (isRunning) {
    emitLog('debug', 'Start requested while simulation is already running');
    return;
  }
  emitLog('info', 'Simulation loop starting');
  isRunning = true;
  lastFrameTimestamp = null;
  animationFrameId = window.requestAnimationFrame(frame);
  updateControlButtons();
}

function stopSimulation(): void {
  if (mode === 'map') {
    // Для карты останавливаем вычисление (но не сбрасываем данные)
    if (!isComputingMap) {
      emitLog('debug', 'Map computation already stopped');
      return;
    }
    emitLog('info', 'Stopping map computation');
    cancelMapComputation();
    updateControlButtons();
    return;
  }

  // Для одиночного маятника
  if (!isRunning) {
    emitLog('debug', 'Stop requested while simulation is already stopped');
    return;
  }
  emitLog('info', 'Simulation loop stopping');
  if (animationFrameId !== null) {
    window.cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
  isRunning = false;
  lastFrameTimestamp = null;
  updateControlButtons();
}

function updateControlButtons(): void {
  // Обновляем текст кнопок в зависимости от режима
  const startButton = controls.start;
  const stopButton = controls.stop;
  const resetButton = controls.reset;

  if (startButton) {
    const singleLabel = startButton.querySelector<HTMLElement>('[data-label="single"]');
    const mapLabel = startButton.querySelector<HTMLElement>('[data-label="map"]');
    if (singleLabel && mapLabel) {
      singleLabel.style.display = mode === 'single' ? 'inline' : 'none';
      mapLabel.style.display = mode === 'map' ? 'inline' : 'none';
    }
  }

  if (stopButton) {
    const singleLabel = stopButton.querySelector<HTMLElement>('[data-label="single"]');
    const mapLabel = stopButton.querySelector<HTMLElement>('[data-label="map"]');
    if (singleLabel && mapLabel) {
      singleLabel.style.display = mode === 'single' ? 'inline' : 'none';
      mapLabel.style.display = mode === 'map' ? 'inline' : 'none';
    }
  }

  // reset кнопка больше не нужна в режиме карты, поэтому не обновляем её текст

  // Управляем видимостью кнопок в зависимости от режима
  if (mode === 'map') {
    // Для карты: скрываем reset, показываем restartMap
    controls.reset?.style.setProperty('display', 'none');
    controls.restartMap?.style.setProperty('display', 'block');
    
    // Для карты кнопки работают на основе состояния вычисления карты
    controls.start?.toggleAttribute('disabled', isComputingMap);
    controls.stop?.toggleAttribute('disabled', !isComputingMap);
    controls.restartMap?.toggleAttribute('disabled', isComputingMap); // Нельзя перезапустить во время вычисления
  } else {
    // Для одиночного маятника: показываем reset, скрываем restartMap
    controls.reset?.style.setProperty('display', 'block');
    controls.restartMap?.style.setProperty('display', 'none');
    
    // Для одиночного маятника
    const ready = Boolean(pendulum);
    controls.start?.toggleAttribute('disabled', !ready || isRunning);
    controls.stop?.toggleAttribute('disabled', !ready || !isRunning);
    controls.reset?.toggleAttribute('disabled', !ready);
  }
}

async function setMode(next: Mode): Promise<void> {
  if (mode !== next) {
    const previous = mode;
    mode = next;
    emitLog('info', 'Visualization mode changed', { previous, next });
    applyTrailLimit();

    if (previous === 'map' && next !== 'map') {
      if (isRunning) {
        stopSimulation();
      }
      cancelMapComputation();
      if (canvas) {
        canvas.style.cursor = 'default';
      }
      isDraggingMap = false;
    }

    const controlsElement = document.querySelector<HTMLElement>('[data-element="controls"]');
    if (controlsElement) {
      controlsElement.style.display = 'block';
    }

    const massesGroup = document.querySelector<HTMLElement>('[data-group="masses"]');
    const lengthsGroup = document.querySelector<HTMLElement>('[data-group="lengths"]');
    const anglesGroup = document.querySelector<HTMLElement>('[data-group="angles"]');
    const velocitiesGroup = document.querySelector<HTMLElement>('[data-group="velocities"]');
    const mapSettingsGroup = document.querySelector<HTMLElement>('[data-group="map-settings"]');

    if (next === 'map') {
      // In map mode leave mass/length controls visible, hide angle/velocity inputs
      if (massesGroup) massesGroup.style.display = 'block';
      if (lengthsGroup) lengthsGroup.style.display = 'block';
      if (anglesGroup) anglesGroup.style.display = 'none';
      if (velocitiesGroup) velocitiesGroup.style.display = 'none';
      if (mapSettingsGroup) mapSettingsGroup.style.display = 'block';
    } else {
      // Single mode shows all parameter groups except map settings
      if (massesGroup) massesGroup.style.display = 'block';
      if (lengthsGroup) lengthsGroup.style.display = 'block';
      if (anglesGroup) anglesGroup.style.display = 'block';
      if (velocitiesGroup) velocitiesGroup.style.display = 'block';
      if (mapSettingsGroup) mapSettingsGroup.style.display = 'none';
    }

    if (next === 'map') {
      params = {
        ...params,
        theta1: 0,
        theta2: 0,
        omega1: 0,
        omega2: 0,
      };
      simulationStates = null;
      completedPendulums = 0;
      totalPendulums = 0;
      mapProgressLog.length = 0;
      updateDebugDownloadButtons();
      void ensureStabilityMap();
      if (canvas) {
        canvas.style.cursor = 'grab';
      }
    }

    if (next === 'single' && pendulum) {
      pendulum.update_parameters(params.m1, params.m2, params.l1, params.l2, params.g);
      pendulum.set_state(params.theta1, params.theta2, params.omega1, params.omega2);
      pendulum.clear_trajectory();
    }
  }
  updateModeButtons();
  updateControlButtons();
  updateDebugDownloadButtons();
  updateMetrics();
  updateZoomButton();
  renderScene();
}

async function ensureStabilityMap(): Promise<void> {
  emitLog('debug', 'ensureStabilityMap called');
  if (isComputingMap) {
    emitLog('debug', 'Already computing, skipping');
    return; // Уже вычисляется
  }

  // Проверяем, что WASM инициализирован
  if (typeof DoublePendulum === 'undefined') {
    emitLog('error', 'DoublePendulum not available, WASM may not be initialized');
    return;
  }

  emitLog('debug', 'Starting computation');
  isComputingMap = true;
  mapComputationPromise = computeStabilityMapIterative(params, mapResolutionDeg);
  updateMetrics(); // Обновляем метрики перед началом вычисления
  updateControlButtons(); // Обновляем кнопки
  try {
    await mapComputationPromise;
    emitLog('info', 'Stability map ready for rendering');
  } catch (error) {
    emitLog('error', 'Failed to compute stability map', error);
    isComputingMap = false;
    mapComputationPromise = null;
    updateMetrics(); // Обновляем метрики при ошибке
    updateControlButtons(); // Обновляем кнопки
  } finally {
    if (isComputingMap) {
      isComputingMap = false;
    }
    mapComputationPromise = null;
    updateMetrics(); // Обновляем метрики после завершения
    updateControlButtons(); // Обновляем кнопки
  }
}

function cancelMapComputation(): void {
  if (mapComputationController) {
    mapComputationController.abort();
    mapComputationController = null;
  }
  // Не сбрасываем счетчик итераций при остановке - он сохраняется
  updateControlButtons(); // Обновляем кнопки после отмены
}

async function waitForMapComputation(): Promise<void> {
  if (mapComputationPromise) {
    try {
      await mapComputationPromise;
    } catch {
      // Игнорируем ошибки при отмене
    }
  }
}

async function restartMapComputation(): Promise<void> {
  cancelMapComputation();
  await waitForMapComputation();
  simulationStates = null;
  completedPendulums = 0;
  totalPendulums = 0;
  mapProgressLog.length = 0;
  updateDebugDownloadButtons();
  await ensureStabilityMap();
}

function updateModeButtons(): void {
  if (!modeButtons) {
    return;
  }
  modeButtons.forEach((button) => {
    const targetMode = button.dataset.mode as Mode | undefined;
    button.classList.toggle('is-active', targetMode === mode);
  });
}

function applyTrailLimit(): void {
  if (!pendulum) {
    return;
  }
  const limit = TRAIL_LIMIT[mode];
  emitLog('debug', 'Applying trail limit', { mode, limit });
  pendulum.set_trajectory_limit(limit);
}

function frame(timestamp: number): void {
  if (!pendulum || !ctx) {
    emitLog('debug', 'Skipping frame because simulation resources are missing', {
      hasPendulum: Boolean(pendulum),
      hasContext: Boolean(ctx),
    });
    return;
  }

  if (lastFrameTimestamp === null) {
    lastFrameTimestamp = timestamp;
  }
  const delta = Math.min(MAX_FRAME_DELTA, (timestamp - lastFrameTimestamp) / 1000);
  lastFrameTimestamp = timestamp;
  if (delta >= MAX_FRAME_DELTA) {
    emitLog('debug', 'Frame delta capped to maintain stability', { delta, timestamp });
  }

  try {
    flushParameterChanges();
  } catch (error) {
    emitLog('error', 'Failed to flush parameter changes during frame', error);
  }

  // В режиме карты не нужно шагать одиночный маятник
  if (mode === 'single') {
    try {
      pendulum.step(delta);
    } catch (error) {
      emitLog('error', 'Simulation step threw an error. Stopping loop.', {
        delta,
        error,
      });
      stopSimulation();
      return;
    }
  }

  try {
    renderScene();
  } catch (error) {
    emitLog('error', 'Rendering failed. Stopping loop to avoid cascading errors.', error);
    stopSimulation();
    return;
  }

  try {
    updateMetrics();
  } catch (error) {
    emitLog('warn', 'Metric update failed', error);
  }

  animationFrameId = window.requestAnimationFrame(frame);
}

function getCanvasSpace(): CanvasSpace {
  const referenceLength = Math.max(MAX_PENDULUM_LENGTH, 0.1);
  const shorterSide = Math.min(canvasWidth, canvasHeight);
  const margin = shorterSide * 0.06;
  const usable = shorterSide - margin * 2;
  const scale = (usable / referenceLength) * getCurrentZoom();
  const origin: CanvasPoint = {
    x: canvasWidth / 2,
    y: canvasHeight / 4,
  };
  return { origin, scale };
}

function readTuple(value: unknown): [number, number] {
  if (Array.isArray(value) && value.length >= 2) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    return [Number.isFinite(x) ? x : 0, Number.isFinite(y) ? y : 0];
  }
  return [0, 0];
}

function toCanvasPoint(point: [number, number], space: CanvasSpace): CanvasPoint {
  return {
    x: space.origin.x + point[0] * space.scale,
    y: space.origin.y + point[1] * space.scale,
  };
}

function drawMass(position: CanvasPoint, mass: number, color: string): void {
  if (!ctx) {
    return;
  }
  const radius = MASS_RADIUS_BASE + Math.min(Math.sqrt(Math.max(mass, 0.1)), 1.8) * 4;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(position.x, position.y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawTrajectory(space: CanvasSpace): void {
  if (!pendulum || !ctx) {
    return;
  }
  const raw = pendulum.trajectory();
  if (!Array.isArray(raw) || raw.length < 2) {
    return;
  }
  const context = ctx as CanvasRenderingContext2D;
  context.strokeStyle = COLORS.trail;
  context.lineWidth = mode === 'single' ? 1.5 : 1.2;
  context.beginPath();
  raw.forEach((point, index) => {
    const canvasPoint = toCanvasPoint(readTuple(point), space);
    if (index === 0) {
      context.moveTo(canvasPoint.x, canvasPoint.y);
    } else {
      context.lineTo(canvasPoint.x, canvasPoint.y);
    }
  });
  context.stroke();
}

function renderScene(): void {
  if (!ctx) {
    return;
  }

  const space = getCanvasSpace();
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  if (mode === 'single' && pendulum) {
    const pivot: CanvasPoint = { x: space.origin.x, y: space.origin.y };
    const m1 = toCanvasPoint(readTuple(pendulum.m1_position()), space);
    const m2 = toCanvasPoint(readTuple(pendulum.m2_position()), space);

    // Всегда рисуем траекторию в режиме single
    drawTrajectory(space);

    ctx.strokeStyle = COLORS.rod;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pivot.x, pivot.y);
    ctx.lineTo(m1.x, m1.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(m1.x, m1.y);
    ctx.lineTo(m2.x, m2.y);
    ctx.stroke();

    drawMass(m1, params.m1, COLORS.mass1);
    drawMass(m2, params.m2, COLORS.mass2);

    ctx.fillStyle = COLORS.rod;
    ctx.beginPath();
    ctx.arc(pivot.x, pivot.y, 4, 0, Math.PI * 2);
    ctx.fill();
  } else if (mode === 'map') {
    renderStabilityMap(space);
  }
}

function renderStabilityMap(space: CanvasSpace): void {
  if (!ctx || !canvas) {
    return;
  }

  // Устанавливаем курсор для карты
  if (mode === 'map') {
    canvas.style.cursor = isDraggingMap ? 'grabbing' : 'grab';
  }

  emitLog('debug', `renderStabilityMap: simulationStates=${!!simulationStates}, size=${simulationStates?.size || 0}, isComputingMap=${isComputingMap}`);

  // Если карты нет или она пуста, и вычисление не идет, запускаем вычисление
  if ((!simulationStates || simulationStates.size === 0) && !isComputingMap) {
    emitLog('debug', 'Starting stability map computation');
    ensureStabilityMap();
  }

  if (!simulationStates || simulationStates.size === 0) {
    // Если карта еще не готова, показываем сообщение
    ctx.fillStyle = '#ffffff';
    ctx.font = '20px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(
      isComputingMap ? 'Вычисление карты стабильности...' : 'Карта стабильности не готова',
      canvasWidth / 2,
      canvasHeight / 2
    );
    return;
  }

  const resolution = mapResolutionDeg; // градусов между точками
  const step = resolution * DEG_TO_RAD;
  const minAngle = -180 * DEG_TO_RAD;
  const maxAngle = 180 * DEG_TO_RAD;

  // Размер области для карты с учетом зума
  const baseMapSize = Math.min(canvasWidth, canvasHeight) * 0.8;
  const mapSize = baseMapSize * mapZoom;
  const pixelSize = Math.max(1, mapSize / (360 / resolution) * mapZoom);

  // Центр карты с учетом смещения
  const centerX = canvasWidth / 2 + mapOffsetX;
  const centerY = canvasHeight / 2 + mapOffsetY;

  // Масштаб для преобразования градусов в пиксели
  const scale = mapSize / 360;

  // Определяем видимую область
  const viewHalfWidthDeg = (canvasWidth / 2) / scale;
  const viewHalfHeightDeg = (canvasHeight / 2) / scale;
  const viewMinX = -viewHalfWidthDeg - mapOffsetX / scale;
  const viewMaxX = viewHalfWidthDeg - mapOffsetX / scale;
  const viewMinY = -viewHalfHeightDeg - mapOffsetY / scale;
  const viewMaxY = viewHalfHeightDeg - mapOffsetY / scale;

  // Рисуем карту с учетом тороидальности
  for (let theta1 = minAngle; theta1 <= maxAngle; theta1 += step) {
    for (let theta2 = minAngle; theta2 <= maxAngle; theta2 += step) {
      const simState = simulationStates?.get(theta1)?.get(theta2);
      const result = simState?.result;

      // Преобразуем углы в градусы
      const theta1Deg = theta1 / DEG_TO_RAD;
      const theta2Deg = theta2 / DEG_TO_RAD;

      // Определяем цвет точки
      let color: string;
      if (result) {
        // Если результат есть, используем цвет стабильности
        color = getStabilityColor(result);
      } else if (simState) {
        // Если состояния есть, но результата нет - вычисляется
        color = '#444444';
      } else {
        // Если состояния нет - не начато
        color = '#222222';
      }

      // Проверяем, находится ли точка в видимой области (с учетом тороидальности)
      for (let dx = -360; dx <= 360; dx += 360) {
        for (let dy = -360; dy <= 360; dy += 360) {
          const xDeg = theta1Deg + dx;
          const yDeg = theta2Deg + dy;
          if (xDeg >= viewMinX && xDeg <= viewMaxX && yDeg >= viewMinY && yDeg <= viewMaxY) {
            // Преобразуем в координаты канваса
            const x = centerX + xDeg * scale;
            const y = centerY + yDeg * scale;

            ctx.fillStyle = color;
            ctx.fillRect(x - pixelSize/2, y - pixelSize/2, pixelSize, pixelSize);
          }
        }
      }
    }
  }

  // Добавляем легенду
  ctx.fillStyle = '#ffffff';
  ctx.font = '14px Arial';
  ctx.textAlign = 'left';
  ctx.fillText('Белый: нестабильные', 10, 30);
  ctx.fillText('Серый: вычисляются (стабильные)', 10, 50);
  ctx.fillText('Синий: нестабильные, которые появились позже (темнее = быстрее)', 10, 70);
  ctx.fillText(`Зум: ${mapZoom.toFixed(1)}x`, 10, 90);
  if (isComputingMap) {
    ctx.fillText(`Итерация: ${simulationStep}`, 10, 110);
  }

  // Адаптивная сетка: показываем только при большом приближении
  if (mapZoom > 2) {
    const gridSpacing = Math.max(45, 90 / mapZoom); // расстояние между линиями сетки в градусах

    ctx.strokeStyle = 'rgba(102, 102, 102, 0.3)';
    ctx.lineWidth = 1;

    // Вертикальные линии сетки
    for (let angle = -180; angle <= 180; angle += gridSpacing) {
      const x = centerX + angle * scale;
      if (x >= 0 && x <= canvasWidth) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvasHeight);
        ctx.stroke();
      }
    }

    // Горизонтальные линии сетки
    for (let angle = -180; angle <= 180; angle += gridSpacing) {
      const y = centerY + angle * scale;
      if (y >= 0 && y <= canvasHeight) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvasWidth, y);
        ctx.stroke();
      }
    }
  }

  // Главные оси всегда видны
  ctx.strokeStyle = '#666666';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(centerX, 0);
  ctx.lineTo(centerX, canvasHeight);
  ctx.moveTo(0, centerY);
  ctx.lineTo(canvasWidth, centerY);
  ctx.stroke();

  // Подписи осей
  ctx.fillStyle = '#cccccc';
  ctx.font = '12px Arial';
  ctx.textAlign = 'center';
  ctx.fillText('θ₁', centerX, 15);
  ctx.textAlign = 'right';
  ctx.fillText('θ₂', canvasWidth - 10, centerY - 5);
}


function mapPointToAngles(x: number, y: number): { theta1: number; theta2: number } {
  const centerX = canvasWidth / 2;
  const centerY = canvasHeight / 2;
  const mapSize = Math.min(canvasWidth, canvasHeight) * 0.8 * mapZoom;

  const relX = (x - centerX - mapOffsetX) / mapZoom;
  const relY = (y - centerY - mapOffsetY) / mapZoom;

  const scale = mapSize / 360;
  const theta1Deg = relX / scale;
  const theta2Deg = relY / scale;

  const theta1 = ((theta1Deg % 360) + 360) % 360;
  const theta2 = ((theta2Deg % 360) + 360) % 360;
  return {
    theta1: (theta1 > 180 ? theta1 - 360 : theta1) * DEG_TO_RAD,
    theta2: (theta2 > 180 ? theta2 - 360 : theta2) * DEG_TO_RAD,
  };
}

function activatePendulumFromMapSelection(theta1Rad: number, theta2Rad: number, options?: { autoStart?: boolean }): void {
  if (isRunning) {
    stopSimulation();
  }
  params.theta1 = theta1Rad;
  params.theta2 = theta2Rad;
  params.omega1 = 0;
  params.omega2 = 0;

  if (pendulum) {
    pendulum.update_parameters(params.m1, params.m2, params.l1, params.l2, params.g);
    pendulum.set_state(params.theta1, params.theta2, params.omega1, params.omega2);
    pendulum.clear_trajectory();
  }

  updateSliderDisplay('theta1', params.theta1 / DEG_TO_RAD);
  updateSliderDisplay('theta2', params.theta2 / DEG_TO_RAD);
  updateSliderDisplay('omega1', 0);
  updateSliderDisplay('omega2', 0);

  setMode('single').then(() => {
    if (options?.autoStart ?? true) {
      startSimulation();
    }
  });
}

function computeEnergy(state: StateVector, config: SimulationParams): { kinetic: number; potential: number; total: number } {
  const { theta1, theta2, omega1, omega2 } = state;
  const { m1, m2, l1, l2, g } = config;

  const vx1 = l1 * omega1 * Math.cos(theta1);
  const vy1 = l1 * omega1 * Math.sin(theta1);
  const vx2 = vx1 + l2 * omega2 * Math.cos(theta2);
  const vy2 = vy1 + l2 * omega2 * Math.sin(theta2);

  const kinetic =
    0.5 * m1 * (vx1 * vx1 + vy1 * vy1) +
    0.5 * m2 * (vx2 * vx2 + vy2 * vy2);

  const potential = -(m1 + m2) * g * l1 * Math.cos(theta1) - m2 * g * l2 * Math.cos(theta2);
  return { kinetic, potential, total: kinetic + potential };
}

function queueMapRenderAndMetrics(): void {
  if (!fastRenderMode) {
    renderScene();
    updateMetrics();
    return;
  }

  if (mapRenderFrameScheduled) {
    return;
  }

  mapRenderFrameScheduled = true;
  window.requestAnimationFrame(() => {
    mapRenderFrameScheduled = false;
    try {
      renderScene();
    } catch (error) {
      emitLog('error', 'Rendering failed during fast map mode', error);
    }
    try {
      updateMetrics();
    } catch (error) {
      emitLog('warn', 'Metric update failed during fast map mode render', error);
    }
  });
}


async function computeStabilityMapIterative(config: SimulationParams, resolution: number = 4): Promise<void> {
  emitLog('debug', 'computeStabilityMapIterative started');
  if (simulationStates === null) {
    simulationStates = new Map<number, Map<number, PendulumSimulationState>>();
    emitLog('debug', 'simulationStates initialized');
  }

  const step = resolution * DEG_TO_RAD; // шаг в радианах
  mapComputationController = new AbortController();
  mapProgressLog.length = 0;
  updateDebugDownloadButtons();

  emitLog('info', `Initializing stability map with resolution ${resolution}° (${(360/resolution) * (360/resolution)} points)`);

  // Диапазон углов: -180° до 180°
  const minAngle = -180 * DEG_TO_RAD;
  const maxAngle = 180 * DEG_TO_RAD;

  // Инициализируем все маятники
  let totalPoints = 0;
  for (let theta1 = minAngle; theta1 <= maxAngle; theta1 += step) {
    let theta1Map = simulationStates.get(theta1);
    if (!theta1Map) {
      theta1Map = new Map<number, PendulumSimulationState>();
      simulationStates.set(theta1, theta1Map);
    }

    for (let theta2 = minAngle; theta2 <= maxAngle; theta2 += step) {
      if (!theta1Map.has(theta2)) {
        const testConfig = { ...config, theta1, theta2, omega1: 0, omega2: 0 };
        const pendulum = new DoublePendulum(
          testConfig.m1, testConfig.m2, testConfig.l1, testConfig.l2, testConfig.g,
          testConfig.theta1, testConfig.theta2, testConfig.omega1, testConfig.omega2
        );

        // Получаем начальную энергию
        let initialEnergy = 0;
        const initialState = pendulum.current_state();
        if (Array.isArray(initialState) && initialState.length >= 4) {
          const state: StateVector = {
            theta1: Number(initialState[0]),
            theta2: Number(initialState[1]),
            omega1: Number(initialState[2]),
            omega2: Number(initialState[3]),
          };
          initialEnergy = computeEnergy(state, testConfig).total;
        }

        theta1Map.set(theta2, {
          pendulum,
          initialEnergy,
          simulationTime: 0,
          isComplete: false
        });

        totalPoints++;
      }
    }
  }

  // Подсчитываем общее количество маятников (включая уже существующие)
  let totalCount = 0;
  let alreadyCompleted = 0;
  for (const [, theta1Map] of simulationStates) {
    totalCount += theta1Map.size;
    for (const [, state] of theta1Map) {
      if (state.isComplete) {
        alreadyCompleted++;
      }
    }
  }
  
  // Устанавливаем общее количество маятников и счетчики
  totalPendulums = totalCount > 0 ? totalCount : totalPoints;
  completedPendulums = alreadyCompleted;
  
  // Сбрасываем счетчик только если это новый запуск (добавлены новые маятники)
  // Если totalPoints === 0, значит все маятники уже были инициализированы - это возобновление
  if (totalPoints > 0) {
    simulationStep = 0; // Сбрасываем счетчик только при новом запуске
    mapProgressLog.length = 0;
    updateDebugDownloadButtons();
  }
  // Иначе сохраняем текущее значение simulationStep (возобновление)
  
  // Обновляем метрики сразу после инициализации
  updateMetrics();

  emitLog('info', `Starting iterative simulation for ${totalPendulums} pendulums (${totalPoints} new, ${alreadyCompleted} already completed)`);

  const dt = 0.01; // шаг симуляции
  const longTermStabilityTime = 100; // время для определения долгосрочной стабильности (секунды)
  const checkStabilityInterval = 100; // проверяем стабильность каждые 100 шагов для оптимизации

  // Итеративная симуляция: по одному шагу для всех маятников (бесконечно, пока есть активные)
  // Начинаем с текущего значения счетчика (0 для нового запуска, сохраненное значение для возобновления)
  let stepIndex = simulationStep;
  while (true) {
    if (mapComputationController.signal.aborted) {
      emitLog('info', 'Stability map computation cancelled');
      return;
    }

    stepIndex++;
    simulationStep = stepIndex; // обновляем счетчик итераций
    let completedThisStep = 0;
    let activePendulums = 0;

    // Собираем состояния всех активных маятников для пакетной обработки
    const activeStates: number[] = [];
    const activeIndices: Array<{ theta1: number; theta2: number; state: PendulumSimulationState }> = [];

    for (const [theta1, theta1Map] of simulationStates) {
      for (const [theta2, state] of theta1Map) {
        if (state.isComplete) continue;

        activePendulums++;
        activeIndices.push({ theta1, theta2, state });

        // Собираем текущее состояние маятника
        const currentState = state.pendulum.current_state();
        if (Array.isArray(currentState) && currentState.length >= 4) {
          activeStates.push(
            Number(currentState[0]), // theta1
            Number(currentState[1]), // theta2
            Number(currentState[2]), // omega1
            Number(currentState[3])  // omega2
          );
        }
      }
    }

    // Если нет активных маятников, выходим
    if (activePendulums === 0) {
      break;
    }

    // Выполняем шаг симуляции для каждого активного маятника
    for (const { theta1, theta2, state } of activeIndices) {
      state.pendulum.step(dt);
      state.simulationTime += dt;

      // Получаем обновленное состояние
      const currentState = state.pendulum.current_state();
      if (Array.isArray(currentState) && currentState.length >= 4) {
        const pendulumState: StateVector = {
          theta1: Number(currentState[0]),
          theta2: Number(currentState[1]),
          omega1: Number(currentState[2]),
          omega2: Number(currentState[3]),
        };

        // Проверяем критерии стабильности
        const currentMaxAngle = Math.max(Math.abs(pendulumState.theta1), Math.abs(pendulumState.theta2));

        if (currentMaxAngle > 2 * Math.PI) {
          state.result = {
            isStable: false,
            instabilityTime: state.simulationTime,
            maxAngle: currentMaxAngle
          };
          state.isComplete = true;
          completedThisStep++;
          completedPendulums++;
          continue;
        }

        // Проверяем изменение энергии
        const currentEnergy = computeEnergy(pendulumState, config).total;
        const energyChange = Math.abs(currentEnergy - state.initialEnergy) / Math.abs(state.initialEnergy);

        if (energyChange > 0.1) { // 10% изменение энергии
          state.result = {
            isStable: false,
            instabilityTime: state.simulationTime,
            maxAngle: currentMaxAngle
          };
          state.isComplete = true;
          completedThisStep++;
          completedPendulums++;
          continue;
        }
      }

      // Проверяем долгосрочную стабильность
      // Если маятник стабилен достаточно долго, помечаем его как стабильный
      if (state.simulationTime >= longTermStabilityTime && !state.isComplete) {
        const currentState = state.pendulum.current_state();
        if (Array.isArray(currentState) && currentState.length >= 4) {
          const pendulumState: StateVector = {
            theta1: Number(currentState[0]),
            theta2: Number(currentState[1]),
            omega1: Number(currentState[2]),
            omega2: Number(currentState[3]),
          };
          const currentMaxAngle = Math.max(Math.abs(pendulumState.theta1), Math.abs(pendulumState.theta2));
          
          // Если маятник стабилен долгое время, помечаем как стабильный
          state.result = {
            isStable: true,
            instabilityTime: longTermStabilityTime,
            maxAngle: currentMaxAngle
          };
          state.isComplete = true;
          completedThisStep++;
          completedPendulums++;
        }
      }
    }

    // Обновляем отображение после каждого шага симуляции
    const progressPercent = totalPendulums > 0 ? computeMapProgressPercent() : 0;
    if (totalPendulums > 0) {
      mapProgressLog.push({ iteration: simulationStep, percent: progressPercent });
    }
    queueMapRenderAndMetrics(); // Итерации/прогресс в панели обновляем каждый шаг

    // Логируем прогресс периодически (каждые 100 шагов)
    if (stepIndex % 100 === 0) {
      emitLog('debug', `Step ${stepIndex}: ${completedThisStep} completed this step, ${activePendulums - completedThisStep} still active`);
    }

    // Небольшая задержка для UI отзывчивости
    await new Promise(resolve => setTimeout(resolve, 1));

    // Если все маятники завершены, выходим
    if (activePendulums === 0) {
      emitLog('info', 'All pendulums completed');
      break;
    }
  }

  emitLog('info', 'Stability map computation completed');
  mapComputationController = null;
  // Финальная отрисовка, чтобы зафиксировать итоговое состояние
  if (fastRenderMode) {
    queueMapRenderAndMetrics();
  } else {
    renderScene();
    updateMetrics();
  }
}

function updateMetrics(): void {
  const iterationsNode = metricOutputs.get('map-iterations');
  const progressNode = metricOutputs.get('map-progress');

  if (iterationsNode) {
    iterationsNode.textContent = simulationStep.toString();
  }

  if (progressNode) {
    if (mode === 'map' && (isComputingMap || totalPendulums > 0)) {
      const percent = computeMapProgressPercent();
      progressNode.textContent = `${percent}%`;
    } else {
      progressNode.textContent = '—';
    }
  }

  updateDebugDownloadButtons();
}

async function bootstrap(): Promise<void> {
  emitLog('info', 'Bootstrapping double pendulum simulation', { params });
  canvas = document.querySelector<HTMLCanvasElement>('#simulation-canvas');
  if (!canvas) {
    emitLog('error', 'Canvas element #simulation-canvas not found');
    return;
  }

  ctx = canvas.getContext('2d');
  if (!ctx) {
    emitLog('error', 'Unable to acquire 2D context');
    return;
  }

  configureCanvas();
  const resizeObserver = new ResizeObserver(() => {
    configureCanvas();
    renderScene();
  });
  resizeObserver.observe(canvas);
  window.addEventListener('resize', configureCanvas);

  // Добавляем обработчики событий для карты
  canvas.addEventListener('contextmenu', handleMapRightClick); // ПКМ для выбора маятника
  canvas.addEventListener('mousedown', handleMapMouseDown); // ЛКМ для начала перетаскивания
  canvas.addEventListener('mousemove', handleMapMouseMove); // Перетаскивание карты
  canvas.addEventListener('mouseup', handleMapMouseUp); // Конец перетаскивания
  canvas.addEventListener('mouseleave', handleMapMouseLeave); // Выход мыши за пределы канваса
  canvas.addEventListener('click', handleMapClick); // Выбор точки на карте
  canvas.addEventListener('wheel', (event) => {
    if (mode === 'map') {
      event.preventDefault();
      if (event.deltaY < 0) {
        mapZoomIn();
      } else {
        mapZoomOut();
      }
    }
  });

  // Добавляем обработчики клавиш для карты
  window.addEventListener('keydown', (event) => {
    if (mode === 'map') {
      switch (event.key) {
        case 'r':
        case 'R':
          resetMapView();
          break;
        case '+':
        case '=':
          mapZoomIn();
          break;
        case '-':
          mapZoomOut();
          break;
      }
    }
  });

  registerControls();
  registerModeSwitcher();
  registerZoomControl();
  registerMetricOutputs();
  registerDebugPanel();
  registerMapSettings();
  bootstrapSliders();
  setMode(mode);
  updateControlButtons();
  emitLog('debug', 'DOM bindings established');

  try {
    diagnosticsState.wasmInitAttempts += 1;
    emitLog('info', 'Initializing WASM runtime', { attempt: diagnosticsState.wasmInitAttempts });
    await initWasm();
    emitLog('info', 'WASM runtime initialized');
    pendulum = new DoublePendulum(
      params.m1,
      params.m2,
      params.l1,
      params.l2,
      params.g,
      params.theta1,
      params.theta2,
      params.omega1,
      params.omega2,
    );
    emitLog('info', 'DoublePendulum instance created', { mode, trailLimit: TRAIL_LIMIT[mode] });
    applyTrailLimit();
    updateControlButtons();
    emitLog('info', 'Simulation ready. Starting loop.');
    startSimulation();
  } catch (error) {
    emitLog('error', 'Bootstrap failed. Simulation loop aborted.', error);
  }
}

void bootstrap();
