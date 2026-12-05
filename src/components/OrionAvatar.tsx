import React, { useRef, useState } from "react";
import type { AvatarActivity, AvatarMood } from "../types";

interface OrionAvatarProps {
  activity: AvatarActivity;
  mood: AvatarMood;
  audioLevel: number;
  size?: "md" | "lg";
  wakePhrase: string;
  copilotShortcut: string;
}

const MOOD_GLOW: Record<AvatarMood, string> = {
  neutral: "rgba(220, 38, 38, 0.28)",
  attentive: "rgba(239, 68, 68, 0.42)",
  delighted: "rgba(244, 63, 94, 0.44)",
  playful: "rgba(225, 29, 72, 0.46)",
  focused: "rgba(185, 28, 28, 0.40)",
};

const ACTIVITY_LABEL: Record<AvatarActivity, string> = {
  idle: "Ready on deck",
  listening: "Listening closely",
  thinking: "Planning steps",
  speaking: "Speaking",
};

export const OrionAvatar: React.FC<OrionAvatarProps> = ({
  activity,
  mood,
  audioLevel,
  size = "lg",
  wakePhrase,
  copilotShortcut,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-ny * 9).toFixed(2)),
      ry: Number((nx * 10).toFixed(2)),
    });
  };

  const resetTilt = () => setTilt({ rx: 0, ry: 0 });

  const reactiveScale = 1 + Math.min(0.08, audioLevel * 0.14);
  const ringOpacity = activity === "speaking" || activity === "listening" ? 0.55 + audioLevel * 0.45 : 0.28;
  const dimensionClass = size === "lg" ? "w-52 h-52 sm:w-60 sm:h-60" : "w-36 h-36";

  // Radial voice spectrum bars rendered smoothly around the portrait circumference
  const barCount = 36;
  const bars = Array.from({ length: barCount }, (_, idx) => {
    const angle = (idx / barCount) * Math.PI * 2 - Math.PI / 2;
    const wave =
      activity === "speaking"
        ? 0.25 + audioLevel * (0.45 + 0.55 * Math.abs(Math.sin(idx * 0.8 + audioLevel * 12)))
        : activity === "listening"
          ? 0.2 + Math.max(0.08, audioLevel) * (0.4 + 0.5 * Math.abs(Math.cos(idx * 0.6)))
          : 0.08;
    const rInner = 114;
    const rOuter = rInner + wave * 16;
    const cx = 136;
    const cy = 136;
    return {
      x1: cx + Math.cos(angle) * rInner,
      y1: cy + Math.sin(angle) * rInner,
      x2: cx + Math.cos(angle) * rOuter,
      y2: cy + Math.sin(angle) * rOuter,
      active: activity === "speaking" || activity === "listening",
    };
  });

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      className="relative flex flex-col items-center justify-center select-none"
    >
      <div
        className="relative flex items-center justify-center transition-transform duration-200 ease-out"
        style={{
          transform: `perspective(900px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
        }}
      >
        {/* Soft crimson atmospheric halo reactive to speech/mic amplitude */}
        <div
          className="absolute inset-0 rounded-full blur-2xl transition-all duration-150 pointer-events-none"
          style={{
            background: `radial-gradient(circle, ${MOOD_GLOW[mood]} 0%, rgba(11,13,18,0) 70%)`,
            transform: `scale(${reactiveScale * 1.12})`,
            opacity: ringOpacity,
          }}
        />

        {/* Circular audio-reactive spectrum ring */}
        <svg
          viewBox="0 0 272 272"
          className="absolute inset-0 w-full h-full pointer-events-none scale-[1.18]"
          aria-hidden="true"
        >
          <circle
            cx="136"
            cy="136"
            r="112"
            fill="none"
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
          <circle
            cx="136"
            cy="136"
            r="114"
            fill="none"
            stroke={activity === "listening" ? "rgba(244,63,94,0.65)" : "rgba(220,38,38,0.45)"}
            strokeWidth="1.5"
            strokeDasharray="16 8 4 8"
            className={activity !== "idle" ? "orion-ring-spin origin-center" : ""}
          />
          {bars.map((b, i) => (
            <line
              key={i}
              x1={b.x1}
              y1={b.y1}
              x2={b.x2}
              y2={b.y2}
              stroke={b.active ? "rgba(248, 113, 113, 0.85)" : "rgba(255, 255, 255, 0.14)"}
              strokeWidth="2"
              strokeLinecap="round"
            />
          ))}
        </svg>

        {/* Crisp circular portrait mask clipping the attached character asset cleanly inside the checkerboard ring */}
        <div
          className={`relative ${dimensionClass} rounded-full overflow-hidden border border-white/15 bg-[#120d11] shadow-[0_20px_50px_rgba(0,0,0,0.65)]`}
          style={{
            transform: `scale(${reactiveScale})`,
            transition: "transform 90ms ease-out",
          }}
        >
          <img
            src="/assets/aistudio/orionch_2d08b60d.png"
            alt="ORION live character avatar"
            draggable={false}
            className="w-full h-full object-cover object-[50%_46%] orion-portrait-breathe"
          />
          {/* Subtle studio rim light & bottom vignette */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                "radial-gradient(circle at 50% 35%, transparent 56%, rgba(11,13,18,0.52) 100%)",
            }}
          />
        </div>
      </div>

      <div className="mt-6 flex flex-col items-center text-center gap-1">
        <div className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${
              activity === "speaking"
                ? "bg-rose-500"
                : activity === "listening"
                  ? "bg-red-400"
                  : activity === "thinking"
                    ? "bg-amber-400"
                    : "bg-zinc-500"
            }`}
          />
          <span className="text-xs font-medium uppercase tracking-[0.14em] text-zinc-300">
            ORION · {ACTIVITY_LABEL[activity]}
          </span>
        </div>
        <p className="text-xs text-zinc-500">
          Say <span className="text-zinc-300 font-medium">&ldquo;{wakePhrase}&rdquo;</span> or press{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/10 text-[11px] text-zinc-300">
            {copilotShortcut}
          </kbd>
        </p>
      </div>
    </div>
  );
};
