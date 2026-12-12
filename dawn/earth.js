// A projected sphere uses the supplied photograph as its visible hemisphere.
// Its stationary horizon and sunrise remain aligned with the underlying image.
const VERTEX = `
attribute vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_image;
uniform vec2 u_resolution;
uniform vec2 u_imageSize;
uniform float u_time;

vec3 photograph(vec2 uv) {
  return texture2D(u_image, vec2(clamp(uv.x, 0.0, 1.0), 1.0 - clamp(uv.y, 0.0, 1.0))).rgb;
}

void main() {
  // Exactly the same crop as background-size: cover; background-position: center 48%.
  float scale = max(u_resolution.x / u_imageSize.x, u_resolution.y / u_imageSize.y);
  vec2 size = u_imageSize * scale;
  vec2 offset = (u_resolution - size) * vec2(0.5, 0.48);
  vec2 pixel = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec2 uv = (pixel - offset) / size;
  vec3 original = photograph(uv);

  // The visible limb of this photograph is the top of a much larger sphere.
  // Intersect the orthographic view with that sphere, then rotate the resulting
  // 3D surface normal before projecting back into the photographed hemisphere.
  float aspect = u_imageSize.x / u_imageSize.y;
  float radius = 4.53;
  vec2 plane = vec2((uv.x - 0.5) * aspect, uv.y - 0.484 - radius);
  float inside = radius - length(plane);
  vec2 normalXY = plane / radius;
  float normalZ = sqrt(max(0.0, 1.0 - dot(normalXY, normalXY)));
  float phase = 6.28318530718 * u_time / 90.0;
  float angle = 0.028 * sin(phase);
  float rotatedX = normalXY.x * cos(angle) + normalZ * sin(angle);
  vec2 surfaceUV = vec2(0.5 + rotatedX * radius / aspect, uv.y);
  float sourceBounds = smoothstep(0.0, 0.08, surfaceUV.x) * smoothstep(0.0, 0.08, 1.0 - surfaceUV.x);
  float screenBounds = smoothstep(0.0, 0.07, uv.x) * smoothstep(0.0, 0.07, 1.0 - uv.x);
  float surface = smoothstep(0.004, 0.035, inside) * sourceBounds * screenBounds;
  vec3 ground = mix(original, photograph(surfaceUV), surface);

  // Move the photograph's existing blue-white clouds at a slightly different
  // orbital speed. The chroma mask leaves warm city lights on the surface.
  float cloudAngle = angle * 1.35 + 0.0025 * sin(phase * 2.0);
  float cloudX = normalXY.x * cos(cloudAngle) + normalZ * sin(cloudAngle);
  vec2 cloudUV = vec2(0.5 + cloudX * radius / aspect, uv.y);
  float cloudLight = dot(ground, vec3(0.2126, 0.7152, 0.0722));
  float clouds = smoothstep(0.12, 0.32, cloudLight) * smoothstep(-0.02, 0.12, ground.b - ground.r);
  ground = mix(ground, photograph(cloudUV), 0.28 * clouds * surface);

  // A thin atmospheric shell and a restrained, fixed-position sunrise glow.
  float atmosphere = exp(-abs(inside) * 240.0);
  float sun = exp(-length((uv - vec2(0.5, 0.484)) * vec2(5.0, 14.0)) * 6.0);
  float shimmer = 0.5 + 0.5 * sin(phase * 2.0);
  ground += vec3(0.015, 0.050, 0.075) * atmosphere * (0.35 + 0.18 * shimmer);
  ground += vec3(0.045, 0.023, 0.006) * sun * (0.24 + 0.10 * shimmer);

  // Existing stars only; no generated stars or moving sky geometry.
  float sky = smoothstep(0.008, 0.06, -inside);
  float star = smoothstep(0.32, 0.75, dot(original, vec3(0.2126, 0.7152, 0.0722))) * sky * (1.0 - sun);
  ground *= 1.0 + 0.012 * star * sin(phase * 2.0 + uv.x * 173.0 + uv.y * 241.0);
  gl_FragColor = vec4(ground, 1.0);
}
`;

const LOOP_SECONDS = 90;
const FRAME_MS = 1000 / 24;
const MAX_PIXELS = 1_600_000;
const MAX_DPR = 1.25;

/** Mount a self-contained, local WebGL cinemagraph over the original CSS image. */
export function mountEarth(canvas, imageUrl) {
  const noop = { setMotion() {}, destroy() {} };
  if (!canvas || !canvas.style || typeof canvas.getContext !== 'function') return noop;
  canvas.style.visibility = 'hidden';
  const win = typeof window === 'undefined' ? null : window;
  const doc = typeof document === 'undefined' ? null : document;
  if (!win || !doc || typeof win.requestAnimationFrame !== 'function' || typeof win.Image !== 'function') return noop;

  let gl = null, program = null, buffer = null, texture = null, uniforms = null;
  let image = null, ready = false, lost = false, destroyed = false, enabled = true;
  let frame = null, lastDraw = null, nextDraw = 0, elapsed = 0, quality = 1, slow = 0;
  const preference = typeof win.matchMedia === 'function' ? win.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const active = () => enabled && !destroyed && !lost && ready && !preference?.matches && doc.visibilityState !== 'hidden';

  function stop(hide = false) {
    if (frame !== null) win.cancelAnimationFrame(frame);
    frame = null;
    lastDraw = null;
    nextDraw = 0;
    slow = 0;
    if (hide) canvas.style.visibility = 'hidden';
  }

  function schedule() {
    if (active() && frame === null) frame = win.requestAnimationFrame(tick);
  }

  function sizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    let dpr = Math.min(MAX_DPR, Math.max(1, Number(win.devicePixelRatio) || 1)) * quality;
    dpr = Math.min(dpr, Math.sqrt(MAX_PIXELS / (rect.width * rect.height)));
    const width = Math.max(1, Math.floor(rect.width * dpr));
    const height = Math.max(1, Math.floor(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    return true;
  }

  function tick(timestamp) {
    frame = null;
    if (!active()) return;
    if (lastDraw === null || timestamp >= nextDraw - 0.25) {
      const delta = lastDraw === null ? 0 : Math.max(0, timestamp - lastDraw);
      nextDraw = lastDraw === null || timestamp - nextDraw > FRAME_MS ? timestamp + FRAME_MS : nextDraw + FRAME_MS;
      lastDraw = timestamp;
      if (delta > 100) slow++;
      else slow = Math.max(0, slow - 1);
      if (slow >= 12) { quality = Math.max(0.5, quality * 0.8); slow = 0; }
      elapsed = (elapsed + Math.min(delta, 250) / 1000) % LOOP_SECONDS;
      try {
        if (sizeCanvas()) {
          gl.useProgram(program);
          gl.uniform2f(uniforms.resolution, canvas.width, canvas.height);
          gl.uniform2f(uniforms.imageSize, image.naturalWidth, image.naturalHeight);
          gl.uniform1f(uniforms.time, elapsed);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          canvas.style.visibility = 'visible';
        }
      } catch (_) { ready = false; stop(true); release(); return; }
    }
    schedule();
  }

  function compile(kind, source) {
    const shader = gl.createShader(kind);
    if (!shader) throw new Error('Shader unavailable');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      throw new Error('Shader compilation failed');
    }
    return shader;
  }

  function initialize() {
    try {
      gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
      if (!gl) return false;
      const vertex = compile(gl.VERTEX_SHADER, VERTEX);
      let fragment;
      try { fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT); }
      catch (error) { gl.deleteShader(vertex); throw error; }
      program = gl.createProgram();
      if (!program) { gl.deleteShader(vertex); gl.deleteShader(fragment); return false; }
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);
      buffer = gl.createBuffer();
      texture = gl.createTexture();
      if (!buffer || !texture) return false;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'a_position');
      if (position < 0) return false;
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.uniform1i(gl.getUniformLocation(program, 'u_image'), 0);
      uniforms = {
        resolution: gl.getUniformLocation(program, 'u_resolution'),
        imageSize: gl.getUniformLocation(program, 'u_imageSize'),
        time: gl.getUniformLocation(program, 'u_time'),
      };
      // viewport defaults to the original buffer size, even if no resize occurs.
      gl.viewport(0, 0, canvas.width, canvas.height);
      return true;
    } catch (_) { return false; }
  }

  function release() {
    if (!gl || lost) return;
    if (texture) gl.deleteTexture(texture);
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
    texture = buffer = program = null;
  }

  function onVisibility() {
    if (doc.visibilityState === 'hidden') stop();
    else schedule();
  }
  function onPreference() {
    if (preference?.matches) stop(true);
    else schedule();
  }
  function onLost(event) {
    event.preventDefault();
    lost = true;
    ready = false;
    stop(true);
  }
  function onRestored() {
    if (destroyed || !image?.naturalWidth) return;
    lost = false;
    ready = initialize();
    if (!ready) release();
    schedule();
  }
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  doc.addEventListener('visibilitychange', onVisibility);
  preference?.addEventListener?.('change', onPreference);

  image = new win.Image();
  image.decoding = 'async';
  image.onload = () => {
    if (destroyed || lost || !image.naturalWidth || !image.naturalHeight) return;
    ready = initialize();
    if (!ready) { release(); stop(true); return; }
    schedule();
  };
  image.onerror = () => { ready = false; stop(true); };
  image.src = imageUrl;

  return {
    setMotion(value) {
      enabled = Boolean(value);
      if (!enabled) stop(true);
      else schedule();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stop(true);
      image.onload = image.onerror = null;
      image = null;
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      doc.removeEventListener('visibilitychange', onVisibility);
      preference?.removeEventListener?.('change', onPreference);
      release();
    },
  };
}
