// Read only the report. An exported game can contain a large campaign and
// binary assets. Neither import those nor inflate them to check their CRCs.
const MAX_REPORT = 256 * 1024;
const MAX_LOG = 8 * 1024 * 1024;
const MAX_ARCHIVE = 128 * 1024 * 1024;

function check(ok) {
    if (!ok) throw new Error("Unsupported OpenHistoria file");
}

async function reportFromZip(file) {
    check(file.size <= MAX_ARCHIVE);
    const { default: JSZip } = await import("jszip");
    const archive = await JSZip.loadAsync(await file.arrayBuffer());
    const report = archive.file("settings.txt");
    check(report && report.unsafeOriginalName === "settings.txt");
    return new Promise((resolve, reject) => {
        const stream = report.internalStream("uint8array");
        const decoder = new TextDecoder("utf-8", { fatal: true });
        let length = 0;
        let result = "";
        const fail = () => {
            stream.pause();
            reject(new Error("Invalid settings.txt"));
        };
        stream.on("data", bytes => {
            length += bytes.length;
            if (length > MAX_REPORT) return fail();
            try { result += decoder.decode(bytes, { stream: true }); }
            catch { fail(); }
        }).on("error", fail).on("end", () => {
            try { resolve(result + decoder.decode()); }
            catch { fail(); }
        }).resume();
    });
}

export async function readOpenHistoriaFile(file) {
    check(file?.size > 0);
    if (/\.zip$/i.test(file.name)) return reportFromZip(file);
    check(/\.txt$/i.test(file.name) && file.size <= MAX_LOG);
    return file.text();
}

// An optional, separately selected file the player owns. Never take keys
// from a diagnostic, an archive, the OS, or another application's storage.
export async function readOpenHistoriaKeys(file, targets) {
    check(file?.size > 0 && file.size <= 64 * 1024 && /\.json$/i.test(file.name));
    let data;
    try { data = JSON.parse(await file.text()); } catch { check(false); }
    const rows = data?.connections ?? data?.ai_connections;
    check(Array.isArray(rows) && rows.length <= 64);
    const keys = new Map();
    for (const { id, provider, name, endpoint } of targets) {
        const matches = rows.filter(row => row?.name === name && row.provider === provider &&
            (row.endpoint ?? "") === endpoint);
        check(matches.length <= 1);
        if (!matches.length) continue;
        const key = matches[0].apiKey;
        if (key == null || key === "") continue;
        check(typeof key === "string" && validImportedKey(key));
        keys.set(id, key.trim());
    }
    check(keys.size > 0);
    return keys;
}

export function validImportedKey(value) {
    return typeof value === "string" && /^[\x21-\x7e]{1,4096}$/.test(value.trim()) &&
        !/^(?:set|none|null|undefined|redacted|\[redacted\]|\*+)$/i.test(value.trim());
}
