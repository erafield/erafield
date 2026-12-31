import React, { useEffect, useRef, useState } from "react";
import { discoverPlayModels, normalizePlayEndpoint } from "../AI/providerConfig.js";
import { endpointIsLocal } from "../AI/localEndpoint.js";
import { playEndpointAllowed, playEndpointNotice, playNeedsKey } from "../../runtime/web/playProviders.js";

// A switch between keys for the same service keeps the selected model.
// Moving to another server must not send it the old server's model ID.
export function webConnectionPatch(before, next) {
  const patch = { connectionId: next.id };
  if (before?.provider === next.provider &&
      normalizePlayEndpoint(before.provider, before.endpoint) === normalizePlayEndpoint(next.provider, next.endpoint)) return patch;
  return { ...patch, model: next.suggestedModel || "", structuredMode: "auto" };
}

export function WebEndpointHelp({ provider, endpoint }) {
  const base = normalizePlayEndpoint(provider, endpoint);
  if (!playEndpointAllowed(provider, base)) {
    return <span role={endpoint.trim() ? "alert" : undefined}>{playEndpointNotice}</span>;
  }
  if (endpointIsLocal(base) && new URL(base).port === "11434") {
    return <>
      <span>Set this environment variable and restart Ollama. Allow local network access if your browser asks.</span>{" "}
      <code data-no-translate="" style={{ overflowWrap: "anywhere" }}>OLLAMA_ORIGINS={globalThis.location?.origin || "https://erafield.net"}</code>
    </>;
  }
  return <span>{playEndpointNotice}</span>;
}

// Discovery is explicit. Never fetch while typing, display a raw provider error,
// or carry a model list over to another endpoint, credential or connection.
export function WebModelPicker({ connection, model, onSelect, buttonStyle, inputStyle, helperStyle }) {
  const { provider, endpoint, apiKey, id, playKeyRequired } = connection;
  const [models, setModels] = useState([]);
  const [status, setStatus] = useState("");
  const request = useRef(null);
  useEffect(() => {
    setModels([]);
    setStatus("");
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [provider, endpoint, apiKey, id, playKeyRequired]);

  if (!["openai-compatible", "anthropic-compatible", "anthropic", "openai"].includes(provider)) return null;
  const base = normalizePlayEndpoint(provider, endpoint);
  const ready = playEndpointAllowed(provider, base) &&
    (apiKey.trim() || (!playKeyRequired && !playNeedsKey(provider, base)));
  const loading = status === "loading";

  const load = async () => {
    if (request.current) {
      request.current.abort();
      request.current = null;
      setStatus("");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setModels([]);
    setStatus("loading");
    const timer = setTimeout(() => {
      if (request.current !== controller) return;
      controller.abort();
      request.current = null;
      setStatus("failed");
    }, 15000);
    try {
      const ids = await discoverPlayModels({ provider, endpoint: base, apiKey, signal: controller.signal });
      if (controller.signal.aborted) return;
      setModels(ids);
      setStatus(ids.length ? "" : "failed");
    } catch {
      if (!controller.signal.aborted) setStatus("failed");
    } finally {
      clearTimeout(timer);
      if (request.current === controller) request.current = null;
    }
  };

  return <div style={{ display: "grid", gap: "0.4rem", minWidth: 0, marginTop: "0.45rem" }}>
    <button type="button" className="oh-tap-row" style={{ ...buttonStyle, justifySelf: "start", opacity: ready ? 1 : 0.55 }}
      disabled={!ready} onClick={load} aria-busy={loading}>
      {loading ? "Cancel" : "Load models"}
    </button>
    {models.length > 0 && <select aria-label="Choose a model" style={{ ...inputStyle, cursor: "pointer", minWidth: 0 }}
      value={models.includes(model) ? model : ""} onChange={event => onSelect(event.target.value)}>
      <option disabled value="" style={{ color: "black" }}>Choose a model</option>
      {models.map(id => <option data-no-translate="" key={id} value={id} style={{ color: "black" }}>{id}</option>)}
    </select>}
    {status === "failed" && <div role="alert" style={helperStyle}>
      Could not load models. Check the endpoint, key and browser permissions, or enter a model ID manually.
    </div>}
  </div>;
}
