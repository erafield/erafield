/*! erafield - optional War Room interface sounds. AGPL-3.0-or-later. */
import { soundEffectsEnabled } from "../../runtime/vaultSounds.js";
import { getWarRoom, subscribeWarRoom } from "../Map/warRoomStore.js";

// Short filtered paper and switch sounds. No clock or simulation work runs here.
export const listenForOrders = () => {
  let context, buffer, last = getWarRoom();
  const reports = new Set();
  const silence = () => {
    for (const source of reports) source.stop();
    reports.clear();
  };
  const tap = (hz, duration, delay = 0, impact = false) => {
    try {
      if (!soundEffectsEnabled() || !window.AudioContext || document.hidden) return;
      context ??= new window.AudioContext();
      if (context.state === "suspended") context.resume().catch(() => {});
      if (!buffer) {
        buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.65), context.sampleRate);
        const samples = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      const at = context.currentTime + delay;
      const source = context.createBufferSource(), gain = context.createGain(), tone = context.createBiquadFilter();
      source.buffer = buffer;
      tone.type = impact ? "lowpass" : "bandpass";
      tone.frequency.value = hz;
      if (impact) {
        // A brief crack followed by a low, muffled tail. One pair for a
        // contact day, irrespective of how many engagements were recorded.
        reports.add(source);
        source.onended = () => reports.delete(source);
        tone.frequency.exponentialRampToValueAtTime(74, at + duration);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(hz > 500 ? 0.115 : 0.56, at + 0.009);
      } else gain.gain.setValueAtTime(0.13, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      source.connect(tone).connect(gain).connect(context.destination);
      source.start(at);
      source.stop(at + duration);
    } catch { /* An audio device is optional. */ }
  };
  const unsubscribe = subscribeWarRoom(() => {
    const next = getWarRoom(), prev = last;
    last = next;
    if (reports.size && (!next.reviewPlaying || next.reviewDay !== prev.reviewDay || !next.focusedBattle)) silence();
    if (!next.open || prev.battlefield !== next.battlefield) return;
    if (next.reviewDay != null) {
      if (next.reviewPlaying && next.focusedBattle && prev.reviewDay !== next.reviewDay) {
        tap(1900, 0.13, 0, true);
        tap(295, Math.min(0.58, next.reviewDuration / 1200), 0.026, true);
      }
      return;
    }
    if (prev.issuingRoutes && prev.routeDrafts.length && !next.routeDrafts.length) {
      tap(520, 0.08);
      tap(1550, 0.05, 0.07);
    } else if (next.routeDrafts !== prev.routeDrafts && next.routeDrafts.length) tap(830, 0.09);
    else if (next.selected !== prev.selected && next.selected.length) tap(2150, 0.042);
  });
  return () => { unsubscribe(); silence(); context?.close().catch(() => {}); };
};
