/** Wat in Node overal bestaat; de bundel krijgt overal deze. */
import { Buffer } from "buffer";
export { fetch } from "./verkeer.js";

// Het pakket "buffer" kent base64url niet. Lezen kan het wel, als gewone base64.
const tekst = Buffer.prototype.toString, van = Buffer.from as (...a: unknown[]) => Buffer;
Buffer.prototype.toString = function (vorm?: BufferEncoding, ...rest: number[]) {
  return vorm === "base64url" ? tekst.call(this, "base64", ...rest).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : tekst.call(this, vorm, ...rest);
};
Buffer.from = ((x: unknown, vorm?: unknown, ...rest: unknown[]) => van(x, vorm === "base64url" ? "base64" : vorm, ...rest)) as typeof Buffer.from;
export { Buffer };
