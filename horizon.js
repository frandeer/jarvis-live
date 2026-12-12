// Render the depth grid once per layout change. Only the audio scene needs a frame loop.
export function drawHorizon(canvas, app) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const scene = app.querySelector('#scene');
  function paint() {
    if (app.dataset.design !== 'orbit') {
      if (canvas.width) canvas.width = canvas.height = 0;
      return;
    }
    const bounds = app.getBoundingClientRect();
    const { width, height } = bounds;
    const core = scene.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(5500000 / (width * height)));
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const x = width / 2;
    const y = core.top - bounds.top + core.height / 2;
    const radius = Math.min(core.width, core.height) * .41;
    context.setTransform(ratio, 0, 0, ratio, x * ratio, y * ratio);
    const glow = context.createRadialGradient(0, 0, 0, 0, 0, radius * 1.7);
    glow.addColorStop(0, '#001128');
    glow.addColorStop(.42, '#06499826');
    glow.addColorStop(.57, '#007afd33');
    glow.addColorStop(.76, '#006ce31a');
    glow.addColorStop(1, '#006ce300');
    context.fillStyle = glow;
    context.fillRect(-x, -y, width, height);

    // A sparse field and two differently pitched surfaces behind the focal plane.
    let seed = 110;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < Math.min(2800, width * core.height / 520); i++) {
      const px = (random() - .5) * width;
      const py = (random() - .5) * (core.height + 300);
      const size = .45 + Math.pow(random(), 5) * 1.65;
      context.fillStyle = 'rgba(106,201,255,' + (.08 + random() * .55) + ')';
      context.fillRect(px, py, size, size);
    }
    for (let i = -12; i <= 12; i++) {
      for (let j = -7; j <= 7; j++) {
        const px = i * 76, py = j * 76;
        context.fillStyle = '#81daff35';
        context.fillRect(px - 3, py, 7, 1);
        context.fillRect(px, py - 3, 1, 7);
      }
    }
    const limit = Math.min(x, radius * 3.6);
    const field = context.createLinearGradient(-limit, 0, limit, 0);
    for (const [position,alpha] of [[0,0],[.22,1],[.5,0],[.78,1],[1,0]]) {
      field.addColorStop(position, 'rgba(66,190,255,' + alpha + ')');
    }
    context.fillStyle = context.strokeStyle = field;
    context.lineWidth = .65;
    for (let row = 0; row < 46; row++) {
      const z = row / 45;
      context.beginPath();
      for (let px = -limit; px < limit; px += 3) {
        const u = px / radius;
        if (Math.abs(u) < .89) continue;
        const py = radius * (.17 + .46 * z + .19 * Math.sin(u * 3.4 + z * 3.8) + .15 * Math.cos(u * 4.9 - z * 1.9) - z * Math.cos(u * 1.6 + 2) * .32);
        if (px >= radius * .89 && px - 3 < radius * .89) context.moveTo(px, py);
        else context.lineTo(px, py);
        context.globalAlpha = .5 * (1 - z * .7);
        context.fillRect(px, py, 1.15, 1.15);
      }
      context.globalAlpha = (1 - z * .85) * .26;
      context.stroke();
    }
    const floor = radius * .84;
    context.lineWidth = 1;
    for (let j = 1; j < 17; j++) {
      const py = floor + j * j * 1.65;
      context.globalAlpha = .12 * (1 - j / 17);
      context.fillRect(-limit, py, limit * 2, 1);
    }
    context.globalAlpha = .1;
    for (let i = -18; i <= 18; i++) {
      context.beginPath();
      context.moveTo(i * 26, floor);
      context.lineTo(i * 95, floor + 420);
      context.stroke();
    }
    context.globalAlpha = 1;
  }
  app.addEventListener('designchange', paint);
  const observer = new ResizeObserver(paint);
  observer.observe(app);
  observer.observe(scene);
}
