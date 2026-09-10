// Shared VERA flame icon — a blue→teal→green gradient flame with a subtle,
// professional "alive" animation. Reused across every VERA surface (floating
// launcher, chat header, typing indicator, settings, landing avatar) so the
// brand mark stays identical everywhere.
//
// Ported from the EMBR3 ESWMP platform so VERA presents the same identity in
// both systems: same paths, same gradient stops (#1677ff → #13c2c2 → #52c41a),
// same white inner core, same animation timings.
//
// The one deliberate difference is the implementation, not the appearance.
// ESWMP drives its richer tier with Anime.js; this project does not carry that
// dependency, so both tiers here are CSS keyframes using the same durations and
// easings (Anime's inOutSine/inOutQuad map to the cubic-beziers below). Nothing
// about the rendered result changes.
//
// Two animation tiers, both honouring prefers-reduced-motion (they freeze to a
// steady glow):
//   • Default: lightweight glow-pulse + gentle flicker — used on the many small
//     icons so there is no per-instance cost.
//   • `anime` prop: a richer "living flame/core" — pulsing core, breathing glow
//     halo and gentle drift — for hero spots (the landing avatar).
//
// Usage:
//   <VeraFlameIcon size={24} />           // CSS-animated (default)
//   <VeraFlameIcon size={64} anime />     // living flame/core

import { useId } from 'react';

// One <style> injected once per document (keyframes + reduced-motion rules).
const STYLE_ID = 'vera-flame-anim-styles';

function ensureStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById(STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = STYLE_ID;
  el.textContent = `
    .vera-flame { display: inline-flex; line-height: 0; position: relative; }
    .vera-flame svg { display: block; position: relative; z-index: 1; }
    .vera-flame-animated .vera-flame-glow {
      transform-box: fill-box;
      transform-origin: 50% 70%;
      animation: veraFlameFlicker 2.6s ease-in-out infinite;
      filter: drop-shadow(0 0 1.5px rgba(19,194,194,0.55));
      will-change: transform, opacity, filter;
    }
    .vera-flame-animated .vera-flame-core {
      transform-box: fill-box;
      transform-origin: 50% 70%;
      animation: veraFlameCore 1.9s ease-in-out infinite;
    }
    .vera-flame-halo {
      position: absolute; inset: 0; z-index: 0; border-radius: 50%; pointer-events: none;
      background: radial-gradient(circle at 50% 55%, rgba(19,194,194,0.45), rgba(22,119,255,0.12) 55%, transparent 72%);
      opacity: 0.6; will-change: transform, opacity;
    }
    @keyframes veraFlameFlicker {
      0%,100% { transform: scaleY(1) scaleX(1); opacity: 1; filter: drop-shadow(0 0 1.5px rgba(19,194,194,0.5)); }
      35%     { transform: scaleY(1.06) scaleX(0.98); opacity: 0.94; filter: drop-shadow(0 0 3px rgba(82,196,26,0.6)); }
      70%     { transform: scaleY(0.97) scaleX(1.02); opacity: 1; filter: drop-shadow(0 0 2px rgba(22,119,255,0.55)); }
    }
    @keyframes veraFlameCore {
      0%,100% { opacity: 0.85; transform: scaleY(1); }
      50%     { opacity: 1; transform: scaleY(1.08); }
    }

    /* ── Living-flame tier ──────────────────────────────────────────────
       Mirrors the ESWMP Anime.js timeline exactly. The drift sits on a <g>
       wrapper rather than the path because the path already animates
       transform for scale/rotate on a different period (2400ms vs 2000ms),
       and two CSS animations cannot share one transform property. */
    .vera-flame-anime .vera-flame-glow {
      animation: veraFlameLive 2.4s cubic-bezier(0.37, 0, 0.63, 1) infinite alternate !important;
      filter: drop-shadow(0 0 2px rgba(19,194,194,0.5));
    }
    .vera-flame-anime .vera-flame-drift {
      transform-box: fill-box;
      transform-origin: 50% 70%;
      animation: veraFlameDrift 2s cubic-bezier(0.45, 0, 0.55, 1) infinite alternate;
    }
    .vera-flame-anime .vera-flame-core {
      animation: veraFlameCoreLive 1.5s cubic-bezier(0.37, 0, 0.63, 1) infinite alternate !important;
    }
    .vera-flame-anime .vera-flame-halo {
      animation: veraFlameHalo 1.8s cubic-bezier(0.37, 0, 0.63, 1) infinite alternate;
    }
    @keyframes veraFlameLive {
      from { transform: scaleY(1) scaleX(1) rotate(-1.5deg); }
      to   { transform: scaleY(1.07) scaleX(0.98) rotate(1.5deg); }
    }
    @keyframes veraFlameDrift {
      from { transform: translateY(0); }
      to   { transform: translateY(-0.8px); }
    }
    @keyframes veraFlameCoreLive {
      from { transform: scale(1); opacity: 0.8; }
      to   { transform: scale(1.14); opacity: 1; }
    }
    @keyframes veraFlameHalo {
      from { transform: scale(0.9); opacity: 0.4; }
      to   { transform: scale(1.18); opacity: 0.85; }
    }

    @media (prefers-reduced-motion: reduce) {
      .vera-flame-animated .vera-flame-glow,
      .vera-flame-animated .vera-flame-core,
      .vera-flame-anime .vera-flame-glow,
      .vera-flame-anime .vera-flame-drift,
      .vera-flame-anime .vera-flame-core,
      .vera-flame-anime .vera-flame-halo { animation: none !important; filter: drop-shadow(0 0 2px rgba(19,194,194,0.5)); }
      .vera-flame-halo { opacity: 0.5 !important; }
    }
  `;
  document.head.appendChild(el);
}

export default function VeraFlameIcon({ size = 20, animated = true, anime = false, className = '', title }) {
  // Gradient ids must be unique per instance — two inline SVGs sharing an id
  // makes the second inherit the first's fill.
  const gid = `veraFlame_${useId().replace(/:/g, '')}`;
  ensureStyles();

  return (
    <span
      className={`vera-flame${animated ? ' vera-flame-animated' : ''}${anime ? ' vera-flame-anime' : ''}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      {anime && <span className="vera-flame-halo" aria-hidden="true" />}
      <svg width={size} height={size} viewBox="0 0 24 24" focusable="false">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1677ff" />
            <stop offset="55%" stopColor="#13c2c2" />
            <stop offset="100%" stopColor="#52c41a" />
          </linearGradient>
        </defs>
        {/* Outer flame (glows + flickers). The <g> carries the drift so the path
            keeps its own transform for scale/rotate. */}
        <g className="vera-flame-drift">
          <path
            className="vera-flame-glow"
            fill={`url(#${gid})`}
            d="M12 2c.6 3.2-1.4 4.9-2.9 6.6C7.7 10.2 6.5 11.7 6.5 14a5.5 5.5 0 0 0 11 0c0-1.8-.7-3.1-1.7-4.4-.3.9-.9 1.6-1.8 2 .6-2.2-.2-4.4-1.5-6.1C11.7 4.4 12 3 12 2Z"
          />
        </g>
        {/* Inner core (breathes) */}
        <path
          className="vera-flame-core"
          fill="#ffffff"
          fillOpacity="0.9"
          d="M12.2 14.2c1.3 0 2.1.9 2.1 2 0 1.4-1.1 2.2-2.3 2.2-1.3 0-2.3-.8-2.3-2.1 0-.9.5-1.5 1-2 .1.7.6 1.1 1.2 1.1.7 0 1.1-.5 1.1-1.1 0-.05 0-.1 0-.1Z"
        />
      </svg>
    </span>
  );
}
