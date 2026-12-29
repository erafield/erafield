import { connectDesktop, RestoreHttpError } from "./transport.mjs";

const transientStatuses = new Set([502, 503, 504]);
const transientNetworkCodes = new Set([
  "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EAI_AGAIN", "EHOSTUNREACH",
  "ENETUNREACH", "EPIPE", "ETIMEDOUT", "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_RES_CONTENT_LENGTH_MISMATCH",
  "UND_ERR_SOCKET",
]);

function canRetryRestore(error) {
  if (error instanceof RestoreHttpError) return transientStatuses.has(error.status);
  if (error instanceof DOMException) return error.name === "TimeoutError";
  return transientNetworkCodes.has(error?.code) || transientNetworkCodes.has(error?.cause?.code);
}

const failed = code => Object.assign(new Error("Staging session unavailable"), { code });

export async function connectGameDesktop(code) {
  const connection = await connectDesktop(code);
  let ending = false;
  const current = () => !ending && connection.current();
  const assertCurrent = () => {
    if (!current()) throw failed("session_changed");
  };

  async function sendCurrent(action, body) {
    assertCurrent();
    try {
      return await connection.send(action, body);
    } finally {
      assertCurrent();
    }
  }

  async function send(action, body) {
    if (action !== "restore") return sendCurrent(action, body);

    // Keep the selected revision fixed even if the caller or cloud history changes.
    const revision = Object.freeze({ id: body?.id, sha256: body?.sha256 });
    if (typeof revision.id !== "string" || typeof revision.sha256 !== "string")
      throw failed("invalid_operation");
    try {
      return await sendCurrent(action, revision);
    } catch (error) {
      if (!canRetryRestore(error)) throw error;
    }
    return sendCurrent(action, revision);
  }

  async function checkSession() {
    assertCurrent();
    await connection.checkSession();
    assertCurrent();
    return true;
  }

  async function logout() {
    if (ending) return;
    ending = true;
    await connection.logout();
  }

  return Object.freeze({
    name: connection.name,
    ownerId: connection.ownerId,
    expires: connection.expires,
    current,
    checkSession,
    send,
    logout,
  });
}
