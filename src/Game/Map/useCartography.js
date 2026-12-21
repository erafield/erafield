import { satelliteStyle } from "./atlasLayers.js";
import { request } from "../../runtime/atlasRequest.js";
import { createContext, useCallback, useEffect, useState } from "react";
import { addProtocol, removeProtocol } from "maplibre-gl";
import { streamPalette, streamedStyle, STREAM_SOURCE } from "./streamedStyle.js";
import { MAP_SETTING_KEYS, useMapSettingValue } from "../../runtime/mapSettings.js";
import { PRIVATE_DESKTOP_BUILD } from "../../runtime/privateBuild.js";

// Only the active streamed map eases political paint at street scale.
// Ownership, diplomatic highlights, hit targets and authored styles stay native.
export const CartographyContext = createContext(null);
const STREET_FILL = [[1.5, 0.46], [3.75, 0.56], [5, 0.62], [7, 0.53], [10, 0.36], [13, 0.23], [16, 0.12]];
export const STREAM_CARTOGRAPHY = Object.freeze({ streetFill: STREET_FILL });
let sequence = 0;

// Every mount owns its protocol and abort scope. A late response from a
// previous camera or style cannot tear down the new one.
export function useCartography(earth, online, styleId) {
  const palette = streamPalette(styleId);
  const choice = palette?.id;
  const base = palette?.base ?? choice;
  const buildings = useMapSettingValue(MAP_SETTING_KEYS.buildings3D) === "1" && !palette?.satellite;
  const enabled = PRIVATE_DESKTOP_BUILD && earth && Boolean(choice);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const key = enabled && online ? [choice, attempt].join("-") : "";
  const retry = useCallback(() => setAttempt(n => n + 1), []);

  useEffect(() => {
    if (!key) {
      setResult(null);
      return;
    }
    const protocol = "efatlas" + (++sequence);
    const group = new AbortController();
    const fail = () => {
      if (group.signal.aborted) return;
      group.abort();
      setResult({ key, failed: true });
    };
    const fallback = () => {
      if (group.signal.aborted || !palette.satellite) return;
      const flat = satelliteStyle(palette, protocol, false);
      setResult(old => old?.protocol === protocol && !old.degraded
        ? { ...old, flat, raised: flat, degraded: true } : old);
    };
    addProtocol(protocol, async ({ url }, controller) => {
      const path = url.slice(protocol.length + 3);
      if (palette.satellite
        ? !/^satellite\/(earth|detail)\/\d{1,2}\/\d{1,5}\/\d{1,5}\.(jpg|png)$/.test(path)
        : !/^tile\/[0-9]{8}_[0-9]{6}_pt\/\d{1,2}\/\d{1,5}\/\d{1,5}\.pbf$/.test(path))
        throw Error("Invalid tile");
      const signal = AbortSignal.any([controller.signal, group.signal]);
      try {
        const response = await request(path, signal);
        const data = await response.arrayBuffer();
        return { data };
      } catch (error) {
        if (!signal.aborted) path.startsWith("satellite/detail/") ? fallback() : fail();
        throw error;
      }
    });
    if (palette.satellite) {
      const flat = satelliteStyle(palette, protocol);
      setResult({ key, flat, raised: flat, protocol, fail, fallback });
    } else request("style/" + base, group.signal)
      .then(response => response.json())
      .then(data => {
        if (group.signal.aborted) return;
        // A 3D toggle changes the presentation, not the tile generation or
        // subscription. Validate both once and never fetch another style for it.
        const flat = streamedStyle(data, choice, false, protocol);
        const raised = streamedStyle(data, choice, true, protocol);
        setResult({ key, flat, raised, protocol, fail });
      })
      .catch(fail);
    return () => {
      group.abort();
      removeProtocol(protocol);
    };
  }, [key, choice, base, palette]);

  const current = key && result?.key === key ? result : null;
  const onError = useCallback(event => {
    const id = event.sourceId || event.error?.sourceId;
    if (id === "ef-detail") current?.fallback?.();
    else if (id === STREAM_SOURCE || id === "ef-earth") current?.fail?.();
    else console.error(event.error);
  }, [current]);
  return {
    style: buildings ? current?.raised : current?.flat,
    key: current?.protocol ? current.protocol + (current.degraded ? "-overview" : "") + (buildings ? "-3d" : "-2d") : "",
    dark: Boolean(palette?.dark), retry, onError,
    degraded: current?.degraded === true,
    failed: current?.failed === true,
    pending: Boolean(key && !current),
  };
}
