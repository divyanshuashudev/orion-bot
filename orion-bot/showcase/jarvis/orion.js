// ORION live character avatar renderer: renders the circular character portrait with checkerboard edges cleanly
// clipped out, subtle breathing, cursor-reactive parallax, crimson aura pulsing, and voice-reactive shimmer.
(() => {
  const R = (window.Jarvis = window.Jarvis || {});
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  let img = null;
  let imgReady = false;
  function ensureImage() {
    if (img) return img;
    img = new Image();
    img.onload = () => { imgReady = true; };
    const base = typeof document !== 'undefined' && document.currentScript?.src
      ? document.currentScript.src.replace(/\/[^/]+$/, '/')
      : 'jarvis/';
    img.src = base + 'assets/orion-avatar.png';
    return img;
  }
  ensureImage();

  R.orion = {
    level(st) {
      const t = st.t || 0;
      if (st.mode === 'talk' && st.voice != null) return clamp(0.3 + st.voice * 0.9, 0, 1);
      if (st.mode === 'talk') return clamp(0.45 + 0.35 * Math.abs(Math.sin(t * 11.3)), 0, 1);
      if (st.mode === 'listen') return clamp(st.heard ?? 0.35 + 0.3 * Math.abs(Math.sin(t * 4.1)), 0, 1);
      if (st.mode === 'think') return 0.3;
      return 0.12 + 0.05 * Math.sin(t * 1.4);
    },

    // Populate subtle perimeter cells in the dither grid so bounds, shadow, and click hit-testing match the avatar.
    body(k, cx, cy, rad, st) {
      const { put, L } = k;
      const v = this.level(st);
      const r = rad * (1 + v * 0.06);
      const steps = 28;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * TAU;
        put(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2);
      }
      put(cx, cy, Math.min(L - 1, 2));
    },

    cursor(k, cx, cy, ax, ay, st) {
      const { put, L } = k;
      const v = this.level(st);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + (st.t || 0) * 1.5;
        put(cx + Math.cos(a) * (3 + v), cy + Math.sin(a) * (3 + v), L - 1);
      }
      put(ax, ay, L);
    },

    // Full-color live character portrait drawn directly onto the 2D canvas.
    paint(ctx, bx, by, rad, st, form) {
      ensureImage();
      const t = st.t || 0;
      const v = this.level(st);
      const mode = st.mode;
      const breath = 1 + Math.sin(t * 1.7) * 0.018 + (mode === 'talk' ? v * 0.045 : 0);
      const r = (form === 'cursor' ? Math.max(14, rad * 0.95) : rad * 1.15) * breath;
      const lookX = clamp(st.look?.[0] ?? 0, -1, 1);
      const lookY = clamp(st.look?.[1] ?? 0, -1, 1);
      const bobY = Math.sin(t * 1.7) * (r * 0.025);

      ctx.save();
      ctx.translate(bx + lookX * r * 0.05, by + bobY + lookY * r * 0.04);

      // Voice / listening / thinking crimson aura ring
      const glowColor = mode === 'listen'
        ? 'rgba(244, 63, 94, 0.85)'
        : mode === 'talk'
          ? 'rgba(225, 29, 72, 0.92)'
          : mode === 'think'
            ? 'rgba(251, 113, 133, 0.78)'
            : 'rgba(190, 18, 60, 0.5)';

      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.03 + v * 0.08), 0, TAU);
      ctx.strokeStyle = glowColor;
      ctx.lineWidth = Math.max(2, r * (0.04 + v * 0.04));
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 14 + v * 18;
      ctx.stroke();
      ctx.restore();

      // Circular clip inside the checkerboard border of orion-avatar.png
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.clip();

      if (imgReady && img.naturalWidth > 0) {
        // Scale slightly up (1.11x) so the outer checkerboard border is completely outside the circular clip.
        const drawSize = r * 2 * 1.11;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
      } else {
        const g = ctx.createRadialGradient(0, -r * 0.2, r * 0.1, 0, 0, r);
        g.addColorStop(0, '#3f1020');
        g.addColorStop(1, '#0b0d12');
        ctx.fillStyle = g;
        ctx.fillRect(-r, -r, r * 2, r * 2);
      }

      // Subtle speaking / listening crimson rim pulse
      if (mode === 'talk' || mode === 'listen') {
        const rim = ctx.createRadialGradient(0, 0, r * 0.65, 0, 0, r);
        rim.addColorStop(0, 'rgba(225, 29, 72, 0)');
        rim.addColorStop(1, `rgba(225, 29, 72, ${0.15 + v * 0.28})`);
        ctx.fillStyle = rim;
        ctx.fillRect(-r, -r, r * 2, r * 2);
      }

      ctx.restore();
    },
  };
})();
