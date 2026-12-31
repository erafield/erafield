// One dedicated worker per request. Pull bytes on demand so streamed turns
// retain backpressure. Cancelling a read also ends the in-flight provider call.
export function sendBrowserProvider(address, { method, headers, body, signal }) {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const worker = new Worker("/play/_ai/provider.js");
        let stream, finished = false;
        function stop(error) {
            if (finished) return;
            finished = true;
            signal?.removeEventListener("abort", abort);
            worker.terminate();
            if (error) {
                if (stream) stream.error(error);
                else reject(error);
            }
        }
        const abort = () => stop(signal.reason || new DOMException("Aborted", "AbortError"));
        const fail = () => stop(new TypeError("Browser provider request failed."));
        signal?.addEventListener("abort", abort, { once: true });
        worker.onerror = worker.onmessageerror = fail;
        worker.onmessage = ({ data }) => {
            if (finished) return;
            if (data.failed) return fail();
            if (data.status) {
                const response = data.done ? null : new ReadableStream({
                    start(controller) { stream = controller; },
                    pull() { worker.postMessage({ next: true }); },
                    cancel() { stop(); },
                });
                resolve(new Response(response, { status: data.status, headers: data.headers }));
                if (data.done) stop();
            } else if (data.done) {
                stream.close();
                stop();
            } else {
                stream.enqueue(data.chunk);
            }
        };
        try {
            worker.postMessage({ address, method, headers: Array.from(headers), body });
        } catch { fail(); }
    });
}
