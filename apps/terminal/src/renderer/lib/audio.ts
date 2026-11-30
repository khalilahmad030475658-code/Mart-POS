/**
 * Optional, volume-controlled audio feedback for scan success and scan error (Blueprint 7.9).
 * Visual flash always accompanies sound for noisy shops; gracefully no-ops when muted or unavailable.
 */

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedCtx;
}

export function playFeedbackTone(kind: "scan_ok" | "scan_error", volume = 0.2): void {
  if (volume <= 0) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state === "suspended") return;

  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "scan_ok" ? "sine" : "square";
    osc.frequency.value = kind === "scan_ok" ? 1320 : 280;
    gain.gain.value = Math.min(0.4, Math.max(0.01, volume));
    osc.connect(gain);
    gain.connect(ctx.destination);
    const durationSec = kind === "scan_ok" ? 0.055 : 0.14;
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + durationSec);
  } catch {
    // Audio playback is strictly optional and never blocks checkout.
  }
}
