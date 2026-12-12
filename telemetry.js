const POLL_MS = 2000;
const FIRST_SAMPLE_MS = 700;
const REQUEST_TIMEOUT_MS = 5000;
const HISTORY_LIMIT = 30;
const GRAPH_WIDTH = 240;
const GRAPH_HEIGHT = 56;
const GRAPH_PADDING = 4;

function number(value) {
  return String(Math.round(value * 100) / 100);
}

function formatUptime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  const remaining = minutes % 60;
  return `${days ? `${days}일 ` : ''}${String(hours).padStart(2, '0')}시간 ${String(remaining).padStart(2, '0')}분`;
}

// A monotone cubic passes through the readings without adding new peaks.
function graph(samples) {
  if (!samples.length) return null;
  let low = Math.min(...samples), high = Math.max(...samples);
  if (high - low < 25) {
    const center = (low + high) / 2;
    low = Math.max(0, Math.min(75, center - 12.5));
    high = low + 25;
  }
  const width = GRAPH_WIDTH - 2 * GRAPH_PADDING;
  const height = GRAPH_HEIGHT - 2 * GRAPH_PADDING;
  const step = width / (Math.max(10, samples.length) - 1);
  const points = samples.map((value, index) => ({
    x: GRAPH_WIDTH - GRAPH_PADDING - (samples.length - 1 - index) * step,
    y: GRAPH_PADDING + (high - value) / (high - low) * height,
  }));
  const last = points.at(-1);
  if (points.length === 1) return { last, line: '', area: '' };

  const slopes = points.slice(1).map((point, index) =>
    (point.y - points[index].y) / (point.x - points[index].x));
  const tangents = points.map((_point, index) => {
    if (index === 0) return slopes[0];
    if (index === points.length - 1) return slopes.at(-1);
    const before = slopes[index - 1], after = slopes[index];
    if (before * after <= 0) return 0;
    return Math.sign(before) * Math.min((Math.abs(before) + Math.abs(after)) / 2, 3 * Math.min(Math.abs(before), Math.abs(after)));
  });
  let line = `M ${number(points[0].x)} ${number(points[0].y)}`;
  for (let index = 0; index < points.length - 1; index++) {
    const first = points[index], second = points[index + 1];
    const third = (second.x - first.x) / 3;
    line += ` C ${number(first.x + third)} ${number(first.y + tangents[index] * third)} ${number(second.x - third)} ${number(second.y - tangents[index + 1] * third)} ${number(second.x)} ${number(second.y)}`;
  }
  return {
    last,
    line,
    area: `${line} L ${number(last.x)} ${GRAPH_HEIGHT - GRAPH_PADDING} L ${number(points[0].x)} ${GRAPH_HEIGHT - GRAPH_PADDING} Z`,
  };
}

function validPercent(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function memoryCapacity(sample) {
  const {memoryUsed, memoryTotal} = sample;
  if (!Number.isFinite(memoryUsed) || !Number.isFinite(memoryTotal) || memoryUsed < 0 || memoryUsed > memoryTotal || memoryTotal <= 0) return '';
  return (memoryUsed / 2 ** 30).toFixed(1) + ' / ' + +(memoryTotal / 2 ** 30).toFixed(1) + ' GB';
}

export function startTelemetry(root, { fetchImpl = globalThis.fetch, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  if (!root) return () => {};
  const doc = root.ownerDocument;
  const cpu = root.querySelector('[data-cpu]');
  const memory = root.querySelector('[data-memory]');
  const capacity = root.querySelector('[data-capacity]');
  const memoryTrack = root.querySelector('[data-memory-track]');
  const uptime = root.querySelector('[data-uptime]');
  const connection = root.querySelector('[data-connection]');
  const line = root.querySelector('[data-cpu-line]');
  const area = root.querySelector('[data-cpu-area]');
  const dot = root.querySelector('[data-cpu-dot]');
  let active = true, inFlight = false, generation = 0;
  let timer = null, controller = null, resumeRequested = false, mayResample = true;
  let history = [];

  function text(element, value) {
    if (element && element.textContent !== value) element.textContent = value;
  }
  function attribute(element, name, value) {
    if (!element) return;
    if (value == null) {
      if (element.hasAttribute(name)) element.removeAttribute(name);
    } else if (element.getAttribute(name) !== String(value)) element.setAttribute(name, String(value));
  }
  function setConnection(state) {
    if (root.dataset.connection !== state) root.dataset.connection = state;
    text(connection, { live: 'Mac 연결됨', pending: '연결 중', offline: '연결 끊김' }[state]);
  }
  function renderGraph() {
    const chart = graph(history);
    attribute(line, 'd', chart?.line || '');
    attribute(area, 'd', chart?.area || '');
    attribute(dot, 'visibility', chart ? 'visible' : 'hidden');
    if (chart) {
      attribute(dot, 'cx', number(chart.last.x));
      attribute(dot, 'cy', number(chart.last.y));
    }
  }
  function clearReadings() {
    text(cpu, '—');
    text(memory, '—');
    text(capacity, '');
    text(uptime, '—');
    if (memoryTrack) {
      if (memoryTrack.style.getPropertyValue('--load') !== '0%') memoryTrack.style.setProperty('--load', '0%');
      attribute(memoryTrack, 'aria-valuenow', null);
    }
    history = [];
    renderGraph();
  }
  function showSample(sample) {
    const cpuValid = validPercent(sample.cpu);
    text(cpu, cpuValid ? String(Math.round(sample.cpu)) : '—');
    const memoryValue = String(sample.memory);
    text(memory, memoryValue);
    text(capacity, memoryCapacity(sample));
    text(uptime, formatUptime(sample.uptime));
    if (memoryTrack) {
      const load = `${memoryValue}%`;
      if (memoryTrack.style.getPropertyValue('--load') !== load) memoryTrack.style.setProperty('--load', load);
      attribute(memoryTrack, 'aria-valuenow', memoryValue);
    }
    if (cpuValid) {
      history.push(sample.cpu);
      if (history.length > HISTORY_LIMIT) history.shift();
    } else history = [];
    renderGraph();
    setConnection('live');
    return cpuValid;
  }
  function schedule(delay) {
    if (!active || doc.hidden) return;
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => { timer = null; void poll(); }, delay);
  }
  async function poll() {
    if (!active || doc.hidden || inFlight) return;
    inFlight = true;
    const requestGeneration = generation;
    const requestController = new AbortController();
    controller = requestController;
    let delay = POLL_MS;
    let timedOut = false;
    const deadline = setTimer(() => {
      timedOut = true;
      if (active && !doc.hidden && generation === requestGeneration) {
        clearReadings();
        setConnection('offline');
      }
      requestController.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl('/api/mac/status', { cache: 'no-store', signal: requestController.signal });
      if (!response.ok) throw new Error('Status unavailable');
      const sample = await response.json();
      if (!active || doc.hidden || generation !== requestGeneration || timedOut) return;
      if (!sample || (sample.cpu !== null && !validPercent(sample.cpu)) || !validPercent(sample.memory)
        || typeof sample.uptime !== 'number' || !Number.isFinite(sample.uptime) || sample.uptime < 0) throw new Error('Invalid status');
      const cpuValid = showSample(sample);
      if (cpuValid) mayResample = true;
      else if (mayResample) { delay = FIRST_SAMPLE_MS; mayResample = false; }
    } catch {
      if (active && !doc.hidden && generation === requestGeneration) {
        clearReadings();
        setConnection('offline');
        mayResample = true;
      }
    } finally {
      clearTimer(deadline);
      if (controller === requestController) controller = null;
      inFlight = false;
      if (active && !doc.hidden) {
        if (generation !== requestGeneration || resumeRequested) {
          resumeRequested = false;
          schedule(0);
        } else schedule(delay);
      }
    }
  }
  function onVisibilityChange() {
    if (!active) return;
    if (doc.hidden) {
      generation++;
      if (timer !== null) { clearTimer(timer); timer = null; }
      controller?.abort();
      clearReadings();
      setConnection('pending');
      mayResample = true;
    } else {
      resumeRequested = inFlight;
      if (!inFlight) void poll();
    }
  }
  clearReadings();
  setConnection('pending');
  doc.addEventListener('visibilitychange', onVisibilityChange);
  if (!doc.hidden) void poll();
  return () => {
    if (!active) return;
    active = false;
    generation++;
    if (timer !== null) clearTimer(timer);
    controller?.abort();
    doc.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
