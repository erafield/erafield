import React, { useEffect, useRef, useCallback } from "react";
import { geoCentroid } from "d3-geo";
import { atlasWorld } from "./atlasWorld.js";
import { reduceMotionEnabled } from "../../../runtime/mapSettings.js";
import { pathArtSource } from "./atlasPlates.js";
import { paintSphere } from "./atlasSphere.js";
import { paintChart } from "./atlasChart.js";
import "./atlasArt.css";

// One clock per visible surface. User interaction can request a single frame
// while automatic movement is off. No window inspection during SSR.
function usePlate(element, paused, mount) {
  const update = useRef(null);
  useEffect(() => {
    const host = element.current;
    const canvas = host.querySelector("canvas") || host;
    if (!canvas.getContext?.("2d") || typeof Path2D === "undefined") return;
    const system = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const events = new AbortController();
    let frame = 0, last = 0, active = true, still = false, drawing = false;
    let visible = true, width = 0, height = 0, scale = 0, force = false;
    const art = mount(host, events.signal, () => request(true));

    function request(once = false) {
      force ||= once;
      if (active && visible && !document.hidden && width && height &&
          (!still || force) && !frame && !drawing) {
        frame = requestAnimationFrame(paint);
      }
    }
    function paint(now) {
      frame = 0;
      const elapsed = last ? now - last : 0;
      if (force || !last || elapsed >= art.interval) {
        drawing = true;
        last = now;
        force = false;
        art.draw(still ? 0 : Math.min(elapsed, 100));
        drawing = false;
      }
      request();
    }
    function refresh() {
      cancelAnimationFrame(frame);
      frame = last = 0;
      still = !!update.current?.paused || !!system?.matches || reduceMotionEnabled();
      host.dataset.still = String(still || !visible || document.hidden);
      request(true);
    }
    function resize() {
      const w = host.clientWidth, h = host.clientHeight, dpr = window.devicePixelRatio || 1;
      if (w === width && h === height && scale === dpr) return;
      width = w;
      height = h;
      scale = dpr;
      if (w && h) art.resize(w, h, dpr);
      refresh();
    }
    update.current = { refresh, paused: false };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
    const viewport = typeof IntersectionObserver === "function"
      ? new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting !== visible) {
            visible = entry.isIntersecting;
            refresh();
          }
        })
      : null;
    observer?.observe(host);
    viewport?.observe(host);
    window.addEventListener("resize", resize, { signal: events.signal });
    document.addEventListener("visibilitychange", refresh, { signal: events.signal });
    system?.addEventListener?.("change", refresh, { signal: events.signal });
    resize();
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      events.abort();
      observer?.disconnect();
      viewport?.disconnect();
      update.current = null;
    };
  }, [element, mount]);
  useEffect(() => {
    if (!update.current) return;
    update.current.paused = paused;
    update.current.refresh();
  }, [paused, mount]);
}

function mountChart(host, signal) {
  let draw, time = 0, x = 0, y = 0, dx = 0, dy = 0;
  window.addEventListener("pointermove", e => {
    if (e.pointerType !== "mouse" || host.dataset.still === "true") return;
    dx = (e.clientX / window.innerWidth - 0.5) * 18;
    dy = (e.clientY / window.innerHeight - 0.5) * 14;
  }, { passive: true, signal });
  return {
    interval: 32,
    resize(w, h) { draw = paintChart(host, w, h); },
    draw(ms) {
      time += ms / 1000;
      if (ms) {
        x += (dx - x) * 0.065;
        y += (dy - y) * 0.065;
      }
      draw(time, x, y);
    }
  };
}

export function AtlasSky({ paused = false, variant = "inner" }) {
  const ref = useRef(null);
  usePlate(ref, paused, mountChart);
  return (
    <div ref={ref} data-variant={variant} className="ef-atlas-sky" aria-hidden="true">
      <canvas className="ef-atlas-coast" />
      <canvas className="ef-atlas-lines" />
      <canvas className="ef-atlas-stars" />
      <canvas className="ef-atlas-routes" />
      <div className="ef-atlas-chart" />
    </div>
  );
}

// Resolves present-day labels on the decorative atlas only. A custom or
// historical country with no match keeps the normal Atlantic view.
export function globeFocus(country) {
  const name = typeof country === "string" ? country : country?.name;
  const key = typeof name === "string" ? name.trim().toLowerCase() : "";
  const lookup = key === "united states" ? "united states of america" : key;
  const feature = atlasWorld.find(f => f.properties.name.toLowerCase() === lookup);
  if (feature) {
    const [longitude, latitude] = geoCentroid(feature);
    if (Number.isFinite(longitude) && Number.isFinite(latitude)) return { longitude, latitude };
  }
  return { longitude: 21, latitude: 32 };
}

function mountGlobe(host, signal, redraw, initialLongitude, initialLatitude) {
  const clamp = value => Math.max(-75, Math.min(75, value));
  const read = (v, fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  let longitude = read(initialLongitude, 21);
  let latitude = clamp(read(initialLatitude, 32));
  let base = longitude, time = 0, draw, hold = null;
  function reset() {
    hold = null;
    base = longitude;
    time = 0;
  }
  host.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    host.setPointerCapture(e.pointerId);
    hold = { id: e.pointerId, x: e.clientX, y: e.clientY, longitude, latitude };
  }, { signal });
  host.addEventListener("pointermove", e => {
    if (hold?.id !== e.pointerId) return;
    longitude = hold.longitude - (e.clientX - hold.x) * 145 / host.clientWidth;
    latitude = clamp(hold.latitude + (e.clientY - hold.y) * 135 / host.clientHeight);
    redraw();
  }, { signal });
  host.addEventListener("lostpointercapture", reset, { signal });
  host.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    e.stopPropagation();
    longitude += e.key === "ArrowRight" ? 8 : e.key === "ArrowLeft" ? -8 : 0;
    latitude = clamp(latitude + (e.key === "ArrowUp" ? 6 : e.key === "ArrowDown" ? -6 : 0));
    reset();
    redraw();
  }, { signal });
  return {
    interval: 64,
    resize(w, h, dpr) {
      draw = paintSphere(host, Math.min(1920, Math.ceil(Math.min(w, h) * Math.max(1.35, dpr))));
    },
    draw(ms) {
      if (!hold && ms) {
        time += ms;
        longitude = base + Math.sin(time / 13000) * 19;
      }
      draw(longitude, latitude);
    }
  };
}

export function AtlasGlobe({ paused = false, longitude = 21, latitude = 32 }) {
  const ref = useRef(null);
  const mount = useCallback((host, signal, redraw) =>
    mountGlobe(host, signal, redraw, longitude, latitude), [longitude, latitude]);
  usePlate(ref, paused, mount);
  return <canvas ref={ref} className="ef-atlas-globe" tabIndex={0} role="img"
    aria-label="World globe. Drag or use arrow keys to rotate." />;
}

export function PathArt({ index }) {
  return <img className="ef-path-art" src={pathArtSource(index)} alt="" draggable={false} />;
}
