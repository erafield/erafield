// Shared same-origin desktop cartography gateway.
export async function request(path, signal) {
  const response = await fetch("/api/erafield/atlas/" + path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers: { "X-erafield-map": "stream" }, mode: "same-origin", redirect: "error", credentials: "omit",
  });
  if (!response.ok) throw Error("Map unavailable");
  return response;
}
