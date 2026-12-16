/*! Open Historia — portions (server relay for OpenAI-style APIs + reasoning toggle) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Qwen/DeepSeek thinking models emit reasoning either in a separate field or inline in
// <think>...</think>. Strip the think block so we return the actual answer; an unclosed
// <think> means the stream was cut mid-thought, leaving no answer, so drop it too.
export function stripThinking(value) {
    if (typeof value !== "string") return "";
    let out = value.replace(/<think>[\s\S]*?<\/think>/gi, "");
    const open = out.search(/<think>/i);
    if (open !== -1) out = out.slice(0, open);
    return out.trim();
}

// Only visible content can be an answer. The same reader receives plain JSON
// and reassembled streams, where reasoning_content becomes reasoning.
// A model can return thoughts alongside a tool call or without ever answering.
export function extractOpenAIMessageText(data) {
    const raw = data?.choices?.[0]?.message?.content;
    if (!Array.isArray(raw)) return stripThinking(raw);
    const text = raw.map(part => {
        if (typeof part === "string") return part;
        if (part?.thought === true || typeof part?.text !== "string") return "";
        return !part.type || part.type === "text" || part.type === "output_text" ? part.text : "";
    }).join("");
    return stripThinking(text);
}
