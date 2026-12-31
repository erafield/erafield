import { CONNECTED_WEB } from "../privateBuild.js";
import { sendBrowserProvider } from "./providerWorker.js";
// Custom connections use the selected protocol. Resolve an absolute base only,
// without embedded credentials, query strings, redirects or a same-site proxy.
const commandOrigin = "https://api.commandcode.ai";
const geminiOrigin = "https://generativelanguage.googleapis.com";

const hostname = url => url.hostname.replace(/\.$/, "");
const isCommandHost = url => hostname(url) === "api.commandcode.ai";
const isGeminiHost = url => hostname(url) === "generativelanguage.googleapis.com";

const compatible = provider => provider === "openai-compatible" || provider === "anthropic-compatible";
const hostedBases = new Map([
    ["https://openrouter.ai", "/api/v1"],
    ["https://api.groq.com", "/openai/v1"],
    ["https://api.openai.com", "/v1"],
    ["https://api.anthropic.com", "/v1"],
]);

function parseAddress(address) {
    // Reject ambiguous inputs before URL can normalize away their syntax.
    const input = String(address ?? "").trim();
    if (!/^https?:\/\/[^/?#@\\\s]+(?:[/?#]|$)/i.test(input) || /[\\\s\x00-\x1f\x7f]/.test(input) ||
        /(?:^|\/)(?:\.|%2e){1,2}(?:\/|[?#]|$)|%2f|%5c/i.test(input)) return null;
    try { return new URL(input); } catch { return null; }
}

function validBase(url) {
    const host = hostname(url);
    if (url.hostname.endsWith(".") || url.username || url.password || /[?#]/.test(url.href) ||
        url.origin === globalThis.location?.origin ||
        host === "erafield.net" || host.endsWith(".erafield.net")) return false;
    if (url.protocol === "https:") return true;
    if (url.protocol !== "http:") return false;
    if (CONNECTED_WEB) return host === "localhost" || host === "127.0.0.1";
    return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
        /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) && /^[0-9.]+$/.test(host) ||
        /^\[(?:::1|f[cd][0-9a-f]{2}:[0-9a-f:]+)\]$/i.test(host);
}

export function isCommandBase(endpoint) {
    const url = parseAddress(endpoint);
    return url?.origin === commandOrigin && validBase(url) && url.pathname.replace(/\/+$/, "") === "/provider/v1";
}

export function normalizePlayEndpoint(provider, endpoint) {
    if (!compatible(provider)) return "";
    const url = parseAddress(endpoint);
    if (!url || !validBase(url) || isGeminiHost(url)) return "";
    let path = url.pathname.replace(/\/+$/, "");
    // Accept a pasted v1 request URL, without truncating custom gateway
    // names such as /services/models or another protocol's route.
    const operation = provider === "openai-compatible" ? "/chat/completions" : "/messages";
    for (const suffix of [operation, "/models"]) {
        if (path.endsWith("/v1" + suffix)) path = path.slice(0, -suffix.length);
    }
    if (!path) {
        const localModelServer = ["11434", "1234"].includes(url.port) && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        path = hostedBases.get(url.origin) ?? (localModelServer ? "/v1" : "");
    }
    const base = url.origin + path;
    return isCommandHost(url) && !isCommandBase(base) ? "" : base;
}

export function playEndpointAllowed(provider, endpoint) {
    return compatible(provider) ? Boolean(normalizePlayEndpoint(provider, endpoint))
        : ["gemini", "anthropic", "openai"].includes(provider);
}

export function playNeedsKey(provider, endpoint) {
    const origin = parseAddress(endpoint)?.origin;
    return !compatible(provider) || origin === commandOrigin || hostedBases.has(origin);
}

function allowed(url, method) {
    const { origin, pathname, search } = url;
    if (isGeminiHost(url)) {
        return origin === geminiOrigin && method === "POST" && !url.username && !url.password && !url.href.includes("#") && (
            (!url.href.includes("?") && /^\/v1beta\/models\/[a-zA-Z0-9._-]+:generateContent$/.test(pathname)) ||
            (search === "?alt=sse" && /^\/v1beta\/models\/[a-zA-Z0-9._-]+:streamGenerateContent$/.test(pathname))
        );
    }
    if (!validBase(url)) return false;
    if (isCommandHost(url)) return origin === commandOrigin && (method === "POST"
        ? /^\/provider\/v1\/(?:chat\/completions|messages)$/.test(pathname)
        : method === "GET" && pathname === "/provider/v1/models");
    if (origin === "https://api.anthropic.com" && pathname.startsWith("/v1/messages/batches")) {
        return method === "POST" ? pathname === "/v1/messages/batches"
            : method === "GET" && /^\/v1\/messages\/batches\/[a-zA-Z0-9_-]+(?:\/results)?$/.test(pathname);
    }
    return method === "POST" ? /\/(?:chat\/completions|messages)$/.test(pathname)
        : method === "GET" && pathname.endsWith("/models");
}

// Providers can quote request credentials in JSON or inside an SSE error.
// Filter the text before any game consumer can display, record or save it.
function redactProviderReply(response, credentials) {
    if (!credentials.length || !response) return response;
    const spellings = [...new Set(credentials.flatMap(key => [
        key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key),
    ]))].sort((a, b) => b.length - a.length);
    const match = new RegExp(spellings.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g");
    const replacement = "[redacted]";
    let pending = "";
    const filter = new TransformStream({
        transform(chunk, controller) {
            const text = pending + chunk;
            let output = "";
            let end = 0;
            for (const found of text.matchAll(match)) {
                output += text.slice(end, found.index) + replacement;
                end = found.index + found[0].length;
            }
            const tail = text.slice(end);
            // Retain only a suffix that could complete a credential in the next chunk.
            // Ordinary text and SSE delimiters can continue immediately.
            let keep = 0;
            for (const key of spellings) {
                for (let size = Math.min(tail.length, key.length - 1); size > keep; size--) {
                    if (tail.endsWith(key.slice(0, size))) {
                        keep = size;
                        break;
                    }
                }
            }
            pending = tail.slice(tail.length - keep);
            output += tail.slice(0, tail.length - keep);
            if (output) controller.enqueue(output);
        },
        flush(controller) {
            if (pending) controller.enqueue(pending);
        },
    });
    const body = response.body?.pipeThrough(new TextDecoderStream()).pipeThrough(filter).pipeThrough(new TextEncoderStream());
    const headers = new Headers(response.headers);
    for (const name of ["content-length", "content-encoding"]) headers.delete(name);
    for (const [name, value] of headers) headers.set(name, value.replace(match, replacement));
    return new Response(body, {
        status: response.status, statusText: response.statusText.replace(match, replacement), headers,
    });
}

// Only the selected provider's protocol headers may leave the connected tab.
// In particular, never forward site credentials or relay-only headers.
const directHeaders = new Set(["accept", "content-type", "authorization", "x-api-key", "x-goog-api-key",
    "anthropic-version", "anthropic-dangerous-direct-browser-access"]);

function connectionAllows(provider, endpoint, url) {
    if (provider === "gemini") return url.origin === geminiOrigin;
    const anthropic = provider === "anthropic" || provider === "anthropic-compatible";
    const base = provider === "openai" ? "https://api.openai.com/v1"
        : provider === "anthropic" ? "https://api.anthropic.com/v1"
        : normalizePlayEndpoint(provider, endpoint);
    return Boolean(base) && (url.href === base + "/models" ||
        url.href === base + (anthropic ? "/messages" : "/chat/completions") ||
        (provider === "anthropic" && url.href.startsWith(base + "/messages/batches")));
}

export async function playProviderFetch(target, init = {}, geminiKey, send = fetch) {
    const url = parseAddress(target);
    const method = init.method || "GET";
    if (!url || !allowed(url, method))
        throw new Error(playEndpointNotice);
    if (geminiKey !== undefined && url.origin !== geminiOrigin) throw new Error("Unexpected Gemini destination.");
    let headers;
    try {
        headers = new Headers(init.headers);
        if (geminiKey !== undefined) headers.set("x-goog-api-key", geminiKey);
    } catch {
        throw new Error("Check that the API key for this tab contains valid header characters.");
    }
    const authorization = headers.get("Authorization");
    const token = authorization?.replace(/^Bearer /i, "");
    const apiKey = headers.get("x-api-key");
    const googleKey = headers.get("x-goog-api-key");
    const relay = url.origin === commandOrigin;
    const credentials = [token, apiKey, googleKey].filter(Boolean);
    if ((authorization && !/^Bearer /i.test(authorization)) || credentials.length > 1 ||
        (googleKey && url.origin !== geminiOrigin) || ((token || apiKey) && url.origin === geminiOrigin) ||
        (CONNECTED_WEB && !relay && [...headers.keys()].some(name => !directHeaders.has(name))) ||
        (playKeys && !playKeys.permits(credentials[0], url)))
        throw new Error("Check the API key and destination for this connection.");
    const options = { method, headers, body: init.body, signal: init.signal, redirect: "error", cache: "no-store" };
    let address = url.href;
    let request = { ...options, mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" };
    // Command Code requires a conversation header its CORS preflight omits.
    // Keep the site login separate and never accept a relay destination from the client.
    if (relay) {
        const key = token || apiKey;
        if (!key) throw new Error("Enter your API key for this tab in Settings before sending a request.");
        if (!/^[\x21-\x7e]{8,512}$/.test(key))
            throw new Error("Check the Command Code API key in Settings.");
        const relayHeaders = new Headers({ "X-erafield-Provider-Key": key, "Content-Type": "application/json" });
        if (method === "POST") {
            const id = headers.get("CommandCode-Session-Id");
            if (!id) throw new Error("Missing Command Code conversation ID.");
            relayHeaders.set("CommandCode-Session-Id", id);
        }
        address = "/play/_ai/command-code/" + url.pathname.slice("/provider/v1/".length);
        request = { ...options, headers: relayHeaders, mode: "same-origin", credentials: "same-origin", referrerPolicy: "same-origin" };
    }
    let response;
    try {
        // The connected document keeps its restricted network policy. Only
        // validated direct requests use the separate provider worker.
        const useWorker = CONNECTED_WEB && send === globalThis.fetch && typeof Worker !== "undefined" &&
            !relay && url.origin !== geminiOrigin;
        response = await (useWorker ? sendBrowserProvider : send)(address, request);
    } catch (error) {
        if (init.signal?.aborted || error?.name === "AbortError") throw error;
        if (url.port === "11434" && ["localhost", "127.0.0.1"].includes(url.hostname)) {
            const origin = globalThis.location?.origin || "https://erafield.net";
            throw new TypeError("Network request failed: the browser could not reach Ollama. Check local network permission and restart Ollama with OLLAMA_ORIGINS=" + origin);
        }
        throw new TypeError(relay
            ? "Network request failed: the browser could not reach the Command Code relay. Check the erafield connection and try again."
            : "Network request failed: the browser could not reach the AI server. Check the URL, browser permissions and the server's allowed origins (CORS).");
    }
    return redactProviderReply(response, credentials);
}

// Save connection metadata in the existing format. A key is bound to the
// current document, connection ID, provider and endpoint, even across tabs.
export function createPlayKeys() {
    let keys = new Map();
    const scope = row => JSON.stringify([row.id, row.provider, row.endpoint]);
    return {
        permits(credential, url) {
            // A new draft may explicitly test a key before saving. A key
            // already held by this tab stays bound to its exact destinations.
            if (!credential) return true;
            let stored = false;
            for (const [identity, value] of keys) {
                if (value?.trim() !== credential) continue;
                stored = true;
                const [, provider, endpoint] = JSON.parse(identity);
                if (connectionAllows(provider, endpoint, url)) return true;
            }
            return !stored;
        },
        redactionEntries() {
            return [...keys.values()].filter(Boolean).map(value => ["play_api_key", value]);
        },
        load(rows) {
            return rows.map(row => ({ ...row, apiKey: keys.get(scope(row)) ?? "" }));
        },
        save(rows, persist) {
            const next = new Map(rows.map(row => [scope(row), row.apiKey]));
            persist(rows.map(row => ({ ...row, apiKey: "" })));
            keys = next;
        },
    };
}

export const playKeyNotice = "This tab holds your key until reload. Command Code requests pass through the erafield host. Other providers receive requests directly from the browser.";
export const playEndpointNotice = "Enter an OpenAI or Anthropic compatible base URL. Use HTTPS or run a local server on localhost or 127.0.0.1. Allow browser requests from this site.";
export const PLAY_BROWSER = [true, "1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_WEB);
export const playKeys = PLAY_BROWSER ? createPlayKeys() : null;
