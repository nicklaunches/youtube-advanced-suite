import { IMAGE_TYPES } from "../storage/images.ts";

export type ImageErrorCode = "host" | "status" | "type" | "size" | "content" | "redirect" | "timeout" | "network";

export class ImageFetchError extends Error {
  override name = "ImageFetchError";
  readonly code: ImageErrorCode;
  constructor(code: ImageErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** True for an https URL on one of `hosts`, on the default port, without credentials. */
export function isAllowedImageUrl(url: string, hosts: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return u.protocol === "https:" && u.port === "" && !u.username && !u.password && hosts.includes(u.hostname);
}

const SIGNATURES: Record<string, (b: Uint8Array) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x),
  "image/gif": (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  "image/webp": (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  "image/avif": (b) => ascii(b, 4, 8) === "ftyp",
};
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** True when the bytes start like the image type they were served as. */
export function looksLike(bytes: Uint8Array, contentType: string): boolean {
  return SIGNATURES[contentType]?.(bytes) ?? false;
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ImageFetchError("size", `the picture is larger than ${maxBytes} bytes`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

export interface ImageDownloadOptions {
  /** The only hosts the picture, and every redirect on the way to it, may be on. */
  hosts: readonly string[];
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/**
 * Downloads a picture with a plain request: no cookies, no authorization header, no referrer, only from `hosts` (every
 * redirect is checked again), raster image types only with the bytes checked against the type's signature, at most
 * `maxBytes`, within `timeoutMs`.
 */
export async function downloadImage(
  url: string,
  options: ImageDownloadOptions,
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const f = options.fetch ?? fetch;
  const { maxBytes } = options;
  const timeout = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let current = url;
  for (let hop = 0; hop <= options.maxRedirects; hop++) {
    if (!isAllowedImageUrl(current, options.hosts))
      throw new ImageFetchError("host", "the picture is not on a YouTube image host");
    try {
      const res = await f(current, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { accept: IMAGE_TYPES.join(", ") },
        signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!location) throw new ImageFetchError("status", `answer ${res.status} without a location`);
        current = new URL(location, current).href;
        continue;
      }
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => {});
        throw new ImageFetchError("status", `answer ${res.status}`);
      }
      const contentType = (res.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      if (!IMAGE_TYPES.includes(contentType)) {
        await res.body?.cancel().catch(() => {});
        throw new ImageFetchError("type", "the answer is not a raster image");
      }
      const declared = Number(res.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new ImageFetchError("size", `the picture is larger than ${maxBytes} bytes`);
      }
      const bytes = await readCapped(res, maxBytes);
      if (!looksLike(bytes, contentType))
        throw new ImageFetchError("content", "the bytes do not match the image type they were served as");
      return { bytes, contentType };
    } catch (e) {
      if (e instanceof ImageFetchError) throw e;
      if (timeout.aborted) throw new ImageFetchError("timeout", "the picture did not arrive in time");
      if (options.signal?.aborted) throw options.signal.reason;
      throw new ImageFetchError("network", "the picture could not be downloaded");
    }
  }
  throw new ImageFetchError("redirect", "too many redirects");
}
