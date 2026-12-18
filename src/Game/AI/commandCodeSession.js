// Command Code groups generation calls by conversation. Keep identifiers opaque:
// no campaign names, prompts, model IDs or account details leave the client.
const sessions = new Map();
const keyFor = (campaign, thread) => JSON.stringify([campaign, thread]);
export function forgetCommandCodeThread(campaign, thread) {
    sessions.delete(keyFor(campaign, thread));
}

// One closure per logical generation, outside the retry, lookup and fallback loops.
// Interactive threads also retain the same identifier when reopened in this session.
export function generationHeaders(campaign, thread) {
    const key = thread ? keyFor(campaign, thread) : null;
    let id = key && sessions.get(key);
    return (url, headers) => {
        let target;
        try { target = new URL(url); } catch { return headers; }
        if (target.origin !== "https://api.commandcode.ai" || target.username || target.password ||
            !/^\/provider\/v1\/(chat\/completions|messages|responses)\/?$/.test(target.pathname)) return headers;
        if (!id) {
            id = (key && sessions.get(key)) || crypto.randomUUID();
            if (key) sessions.set(key, id);
        }
        return { ...headers, "CommandCode-Session-Id": id };
    };
}
