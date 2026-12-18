// Custom connections use the selected protocol. Resolve an absolute base only,
// without embedded credentials, query strings, redirects or a same-site proxy.
function validBase(url) {
    if (url.username || url.password || url.search || url.hash ||
        url.origin === globalThis.location?.origin || url.origin === "https://erafield.net") return false;
    if (url.protocol === "https:") return true;
    if (url.protocol !== "http:") return false;
    const host = url.hostname;
    return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
        /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) && /^[0-9.]+$/.test(host) ||
        /^\[(?:::1|f[cd][0-9a-f]{2}:[0-9a-f:]+)\]$/i.test(host);
}

const commandOrigin = "https://api.commandcode.ai";
export function isCommandBase(endpoint) {
    try {
        const url = new URL(endpoint);
        return url.origin === commandOrigin && url.pathname.replace(/\/+$/, "") === "/provider/v1";
    } catch { return false; }
}

export function playEndpointAllowed(provider, endpoint) {
    if (provider !== "openai-compatible" && provider !== "anthropic-compatible")
        return ["gemini", "anthropic", "openai"].includes(provider);
    try {
        const url = new URL(endpoint);
        return validBase(url) && !/[?#]/.test(endpoint) &&
            (url.origin !== commandOrigin || isCommandBase(endpoint));
    } catch { return false; }
}

export function playNeedsKey(provider, endpoint) {
    return !provider?.endsWith("-compatible") || isCommandBase(endpoint);
}

function allowed(url, method) {
    const { origin, pathname, search } = url;
    if (origin === "https://generativelanguage.googleapis.com" && pathname.startsWith("/v1beta/models/")) {
        return method === "POST" && !url.username && !url.password && !url.hash && (
            (!search && /^\/v1beta\/models\/[a-zA-Z0-9._-]+:generateContent$/.test(pathname)) ||
            (search === "?alt=sse" && /^\/v1beta\/models\/[a-zA-Z0-9._-]+:streamGenerateContent$/.test(pathname))
        );
    }
    if (!validBase(url)) return false;
    if (origin === commandOrigin) return method === "POST"
        ? /^\/provider\/v1\/(?:chat\/completions|messages)$/.test(pathname)
        : method === "GET" && pathname === "/provider/v1/models";
    if (origin === "https://api.anthropic.com" && pathname.startsWith("/v1/messages/batches"))
        return method === "POST" ? pathname === "/v1/messages/batches"
            : method === "GET" && /^\/v1\/messages\/batches\/[a-zA-Z0-9_-]+(?:\/results)?$/.test(pathname);
    return method === "POST" ? /\/(?:chat\/completions|messages)$/.test(pathname)
        : method === "GET" && pathname.endsWith("/models");
}

export async function playProviderFetch(target, init = {}, geminiKey, send = fetch) {
    let url;
    const method = init.method || "GET";
    try { url = new URL(target); } catch { /* do not copy entered addresses into errors */ }
    if (!url || !allowed(url, method)) throw new Error(playEndpointNotice);
    const headers = new Headers(init.headers);
    if (geminiKey !== undefined) {
        if (url.origin !== "https://generativelanguage.googleapis.com") throw new Error("Unexpected Gemini destination.");
        headers.set("x-goog-api-key", geminiKey);
    }
    const options = { method, headers, body: init.body, signal: init.signal, redirect: "error", cache: "no-store" };
    // Command Code requires a conversation header its CORS preflight omits.
    // Keep the site login separate and never accept a relay destination from the client.
    if (url.origin === commandOrigin) {
        const token = headers.get("Authorization")?.replace(/^Bearer /i, "") || headers.get("x-api-key");
        if (!token) throw new Error("Enter your API key for this tab in Settings before sending a request.");
        const relay = new Headers({"X-erafield-Provider-Key": token, "Content-Type":"application/json"});
        if (method === "POST") {
            const id = headers.get("CommandCode-Session-Id");
            if (!id) throw new Error("Missing Command Code conversation ID.");
            relay.set("CommandCode-Session-Id",id);
        }
        return send("/play/_ai/command-code/" + url.pathname.slice("/provider/v1/".length), {
            ...options, headers: relay, mode: "same-origin", credentials:"same-origin", referrerPolicy:"same-origin"
        });
    }
    try {
        return await send(url.href, { ...options, mode: "cors", credentials: "omit", referrerPolicy:"no-referrer" });
    } catch (error) {
        if (init.signal?.aborted || !(error instanceof TypeError)) throw error;
        throw new Error("The browser could not reach the AI server. Check the URL, browser permissions and the server's allowed origins (CORS).");
    }
}

// Save connection metadata in the existing format. A key is bound to the
// current document, connection ID, provider and endpoint, even across tabs.
export function createPlayKeys() {
    let keys = new Map();
    const scope = row => JSON.stringify([row.id, row.provider, row.endpoint]);
    return {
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
export const playEndpointNotice = "Enter an OpenAI or Anthropic compatible base URL. Use HTTPS for remote providers. Local servers must allow browser access from this site.";
export const PLAY_BROWSER = [true, "1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_WEB);
export const playKeys = PLAY_BROWSER ? createPlayKeys() : null;
