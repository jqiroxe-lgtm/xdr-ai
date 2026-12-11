import React, { useEffect, useRef, useState } from 'react';

interface LumenOrbProps {
  size?: 'sm' | 'lg';
}

export const LumenOrb: React.FC<LumenOrbProps> = ({ size = 'lg' }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boostRef = useRef(0);
  const [pulsing, setPulsing] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isSmall = size === 'sm';
    const dim = isSmall ? 28 : 112;
    const scale = dim / 112;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = dim * dpr;
    canvas.height = dim * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    const start = performance.now();

    const particles = Array.from({ length: isSmall ? 6 : 14 }, (_, i) => ({
      angle: (i / (isSmall ? 6 : 14)) * Math.PI * 2,
      radius: (14 + (i % 5) * 7) * scale,
      speed: 0.4 + (i % 4) * 0.22,
      size: Math.max(0.7, (0.9 + (i % 3) * 0.55) * scale),
      hue: i % 2 === 0 ? '185, 235, 255' : '216, 180, 254'
    }));

    const draw = (now: number) => {
      const t = (now - start) * 0.001;
      boostRef.current *= 0.94;
      const boost = boostRef.current;
      const speedMul = 1 + boost * 1.8;

      const cx = dim / 2;
      const cy = dim / 2;
      const r = dim / 2 - (isSmall ? 1 : 2);

      ctx.clearRect(0, 0, dim, dim);

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();

      const baseGrad = ctx.createRadialGradient(
        cx - r * 0.25,
        cy - r * 0.25,
        r * 0.1,
        cx,
        cy,
        r
      );
      baseGrad.addColorStop(0, '#1e3a8a');
      baseGrad.addColorStop(0.55, '#0f172a');
      baseGrad.addColorStop(1, '#050814');
      ctx.fillStyle = baseGrad;
      ctx.fillRect(0, 0, dim, dim);

      ctx.globalCompositeOperation = 'lighter';

      const lobes = [
        {
          ox: Math.cos(t * 1.15 * speedMul) * 16 * scale,
          oy: Math.sin(t * 0.9 * speedMul) * 14 * scale,
          rad: r * 0.88,
          c0: 'rgba(56, 189, 248, 0.72)',
          c1: 'rgba(37, 99, 235, 0.18)'
        },
        {
          ox: Math.cos(t * 0.85 * speedMul + 2.1) * 18 * scale,
          oy: Math.sin(t * 1.25 * speedMul + 1.3) * 16 * scale,
          rad: r * 0.82,
          c0: 'rgba(168, 85, 247, 0.68)',
          c1: 'rgba(99, 102, 241, 0.15)'
        },
        {
          ox: Math.sin(t * 1.35 * speedMul + 4.0) * 13 * scale,
          oy: Math.cos(t * 1.05 * speedMul + 2.5) * 15 * scale,
          rad: r * 0.72,
          c0: 'rgba(244, 114, 182, 0.44)',
          c1: 'rgba(192, 132, 252, 0.08)'
        },
        {
          ox: Math.cos(t * 1.7 * speedMul) * 7 * scale,
          oy: Math.sin(t * 1.5 * speedMul) * 7 * scale,
          rad: r * (0.48 + boost * 0.14),
          c0: 'rgba(224, 242, 254, 0.65)',
          c1: 'rgba(96, 165, 250, 0.05)'
        }
      ];

      for (const lobe of lobes) {
        const g = ctx.createRadialGradient(
          cx + lobe.ox,
          cy + lobe.oy,
          0.5,
          cx + lobe.ox,
          cy + lobe.oy,
          lobe.rad
        );
        g.addColorStop(0, lobe.c0);
        g.addColorStop(0.65, lobe.c1);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx + lobe.ox, cy + lobe.oy, lobe.rad, 0, Math.PI * 2);
        ctx.fill();
      }

      const step = isSmall ? 2 : 3;
      for (let w = 0; w < 3; w++) {
        ctx.beginPath();
        const phase = t * (1.3 + w * 0.35) * speedMul + w * 2.1;
        const amp = (10 + w * 4 + boost * 6) * scale;
        for (let x = 0; x <= dim; x += step) {
          const nx = (x / dim) * Math.PI * 2;
          const y =
            cy +
            Math.sin(nx * 1.6 + phase) * amp * Math.cos(t * 0.7 + w) +
            Math.cos(nx * 0.9 - phase * 0.8) * 6 * scale;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineWidth = Math.max(0.9, (2.2 - w * 0.45) * scale);
        ctx.strokeStyle =
          w === 0
            ? 'rgba(186, 230, 253, 0.55)'
            : w === 1
              ? 'rgba(196, 181, 253, 0.42)'
              : 'rgba(249, 168, 212, 0.32)';
        ctx.stroke();
      }

      for (const p of particles) {
        const a = p.angle + t * p.speed * speedMul;
        const pr = p.radius + Math.sin(t * 1.8 + p.angle) * 4 * scale;
        const px = cx + Math.cos(a) * pr;
        const py = cy + Math.sin(a * 1.1) * pr * 0.82;
        const alpha = 0.45 + 0.4 * Math.sin(t * 2.5 + p.angle);
        ctx.fillStyle = `rgba(${p.hue}, ${alpha})`;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalCompositeOperation = 'source-over';
      const rim = ctx.createRadialGradient(cx, cy, r * 0.62, cx, cy, r);
      rim.addColorStop(0, 'rgba(0,0,0,0)');
      rim.addColorStop(0.84, 'rgba(56, 189, 248, 0.16)');
      rim.addColorStop(0.96, 'rgba(191, 219, 254, 0.52)');
      rim.addColorStop(1, 'rgba(255, 255, 255, 0.75)');
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(cx - r * 0.24, cy - r * 0.42);
      ctx.rotate(-0.42);
      const gloss = ctx.createLinearGradient(0, -14 * scale, 0, 14 * scale);
      gloss.addColorStop(0, 'rgba(255, 255, 255, 0.62)');
      gloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = gloss;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.42, r * 0.19, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [size]);

  const handleTap = () => {
    if (size !== 'lg') return;
    boostRef.current = 1;
    setPulsing(true);
    setTimeout(() => setPulsing(false), 450);
  };

  return (
    <div
      className={`lumen-orb-wrap lumen-orb-${size} ${pulsing ? 'orb-tapped' : ''}`}
      onClick={handleTap}
      onMouseEnter={() => {
        if (size === 'lg') boostRef.current = Math.max(boostRef.current, 0.45);
      }}
      role="img"
      aria-label="Lumen orb"
    >
      <div className="lumen-orb-halo-outer" />
      <div className="lumen-orb-aura" />
      <div className="lumen-orb-ring" />
      <canvas ref={canvasRef} className="lumen-orb-canvas" />
    </div>
  );
};
