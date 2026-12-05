import { createHash } from "node:crypto";

/** The image types stored and served: raster only, no SVG, which could carry script. */
export const IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];

/** IMAGE_TYPES as an SQL list, for `content_type IN (...)`. */
export const IMAGE_TYPE_LIST = IMAGE_TYPES.map((t) => `'${t}'`).join(", ");

/** sha256, base64url. */
export const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("base64url");
