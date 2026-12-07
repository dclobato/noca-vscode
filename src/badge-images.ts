import { Buffer } from "node:buffer";
import type { Fetch } from "./api-client";
import { safeBadgeImageUrl } from "./badge-model";

const MAX_IMAGE_BYTES = 160 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_DIMENSION = 1024;
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const IHDR = Buffer.from("IHDR");
const WORKERS = 6;
const IMAGE_BATCH_TIMEOUT_MS = 12000;

/** Load only a credential-free public PNG; no caller-supplied auth headers. */
export async function fetchBadgeImage(value: unknown, server: string, signal: AbortSignal,
                                      transport: Fetch = fetch): Promise<Buffer | null> {
  const url = safeBadgeImageUrl(value, server);
  if (!url || signal.aborted) { return null; }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) { abort(); }
  const timeout = setTimeout(abort, 5000);
  try {
    const response = await transport(url, { method: "GET", headers: { Accept: "image/png" },
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store", signal: controller.signal });
    if (controller.signal.aborted || response.status !== 200 || response.redirected ||
        (response.url && response.url !== url) || !/^image\/png(?:\s*;|$)/i.test(response.headers.get("Content-Type") ?? "") ||
        Number(response.headers.get("Content-Length")) > MAX_IMAGE_BYTES || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value: chunk, done } = await reader.read();
        if (done) { break; }
        size += chunk.byteLength;
        if (size > MAX_IMAGE_BYTES || controller.signal.aborted) { await reader.cancel().catch(() => undefined); return null; }
        chunks.push(chunk);
      }
    } catch { await reader.cancel().catch(() => undefined); return null; }
    finally { reader.releaseLock(); }
    const bytes = Buffer.concat(chunks, size);
    // Reject non-PNG / exaggerated dimensions before handing bytes to Chromium.
    if (controller.signal.aborted || bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE) ||
        bytes.readUInt32BE(8) !== 13 || !bytes.subarray(12, 16).equals(IHDR)) { return null; }
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION) { return null; }
    return bytes;
  } catch { return null; }
  finally { clearTimeout(timeout); signal.removeEventListener("abort", abort); }
}

/** Bounded worker pool, deduplicating public assets for one explicit refresh. */
export async function loadBadgeImages(urls: readonly (string | null)[], server: string, signal: AbortSignal,
                                      transport: Fetch = fetch,
                                      limits = { totalBytes: MAX_TOTAL_IMAGE_BYTES, batchTimeoutMs: IMAGE_BATCH_TIMEOUT_MS }): Promise<Map<string, string>> {
  const pending = [...new Set(urls.filter((url): url is string => url !== null))];
  const images = new Map<string, string>();
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) { abort(); }
  const timer = setTimeout(abort, limits.batchTimeoutMs);
  let next = 0;
  let remaining = limits.totalBytes;
  const worker = async () => {
    while (!controller.signal.aborted && next < pending.length && remaining > 0) {
      const url = pending[next++];
      const data = await fetchBadgeImage(url, server, controller.signal, transport);
      if (data && !controller.signal.aborted && data.byteLength <= remaining) {
        remaining -= data.byteLength;
        images.set(url, "data:image/png;base64," + data.toString("base64"));
      }
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(WORKERS, pending.length) }, worker)); }
  finally { clearTimeout(timer); signal.removeEventListener("abort", abort); }
  return images;
}
