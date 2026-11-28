/**
 * Transport calls over HTTP (PEN-198): a value with bytes in it, as one body. The browser's
 * engine sends each `GitTransport` call to the relay this way, and the relay answers the same way,
 * so a notebook's files cross as bytes, never as base64 in JSON.
 *
 * A body is `PMW1`, the JSON's length (4 bytes, big-endian), the JSON, then every byte array the
 * value held, one after another. In the JSON each byte array is `{"$bytes":[offset,length]}`,
 * counted from the end of the JSON. Platform-free.
 */

const MAGIC = [0x50, 0x4d, 0x57, 0x31]; // PMW1
const KEY = '$bytes';
const encoder = /* @__PURE__ */ new TextEncoder();
const decoder = /* @__PURE__ */ new TextDecoder();

export class WireError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WireError';
  }
}

/** `value` (JSON, with Uint8Arrays anywhere in it) as one body. */
export function encodeWire(value: unknown): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let at = 0;
  const json = JSON.stringify(value, (_key: string, raw: unknown) => {
    // A Uint8Array has no toJSON, so it reaches the replacer as itself.
    if (raw instanceof Uint8Array) {
      parts.push(raw);
      const offset = at;
      at += raw.byteLength;
      return { [KEY]: [offset, raw.byteLength] };
    }
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && KEY in raw) {
      throw new WireError(`A value cannot hold the key ${KEY}.`);
    }
    return raw;
  });
  const text = encoder.encode(json ?? 'null');
  const out = new Uint8Array(8 + text.byteLength + at);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, text.byteLength);
  out.set(text, 8);
  let place = 8 + text.byteLength;
  for (const part of parts) {
    out.set(part, place);
    place += part.byteLength;
  }
  return out;
}

/** A body `encodeWire` wrote, back as the value; a body it did not write is refused. */
export function decodeWire(body: Uint8Array): unknown {
  if (body.byteLength < 8 || MAGIC.some((byte, i) => body[i] !== byte)) {
    throw new WireError('Not a Penmoss transport body.');
  }
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(4);
  if (8 + length > body.byteLength) throw new WireError('The body was cut short.');
  const data = body.subarray(8 + length);
  return JSON.parse(decoder.decode(body.subarray(8, 8 + length)), (_key, raw: unknown) => {
    if (raw && typeof raw === 'object' && !Array.isArray(raw) && KEY in raw) {
      const span = (raw as Record<string, unknown>)[KEY];
      if (
        !Array.isArray(span) ||
        span.length !== 2 ||
        !span.every((n) => Number.isInteger(n) && (n as number) >= 0) ||
        (span[0] as number) + (span[1] as number) > data.byteLength
      ) {
        throw new WireError('A byte span is out of range.');
      }
      const [offset, size] = span as [number, number];
      return data.slice(offset, offset + size);
    }
    return raw;
  }) as unknown;
}
