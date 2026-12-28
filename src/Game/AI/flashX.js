import { isCommandBase } from "../../runtime/web/playProviders.js";
import { errorParamOf } from "./providerErrors.js";

// Command Code accepts low for FlashX, but rejects the generic medium hint.
// Match the actual outgoing model, including an entry's custom override.
export const isCommandFlashX = (endpoint, model) =>
    model === "z-ai/glm-5.3-flashx" && isCommandBase(endpoint);

const fastTurnKey = "ai_flashx_fast_turns";
export const fastFlashXTurnsEnabled = () => localStorage.getItem(fastTurnKey) === "1";
export const setFastFlashXTurns = enabled => localStorage.setItem(fastTurnKey, enabled ? "1" : "0");

const explicitControls = ["reasoning_effort", "reasoning", "thinking", "enable_thinking", "thinking_budget"];

export const shouldUseLowFlashXEffort = ({ taskKey, tool, wantsReasoning, customParams = {} }) =>
    wantsReasoning && (taskKey === "jumpForward" || taskKey === "autoJumpForward")
    && tool?.name === "submit_jump_result"
    && !explicitControls.some(key => Object.hasOwn(customParams, key));

// A schema, stream or authentication error must not trigger an effort retry.
export function refusedFlashXEffort(payload, message) {
    const param = errorParamOf(payload);
    if (param) return param === "reasoning_effort";
    return /(?:invalid|unsupported|unrecognized|unknown|unexpected|not supported)[^.\n]{0,60}\breasoning_effort\b|\breasoning_effort\b[^.\n]{0,60}(?:not supported|unsupported|not allowed|invalid|must be|only supports)/i.test(message);
}
