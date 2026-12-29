// Only accept a bare HTTPS origin. No embedded credentials, query, fragments,
// redirects, local development URLs or path segments in a saved connection.
export function origin(input: string): string {
  const clean = input.trim();
  const match = clean.match(/^https:\/\/([a-z0-9.-]+)(?::([1-9]\d{0,4}))?\/?$/i);
  if (
    !match ||
    match[1].length > 253 ||
    !match[1].includes('.') ||
    match[1].split('.').some((p) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p)) ||
    !/\.[a-z]{2,63}$/i.test(match[1]) ||
    Number(match[2]) > 65535
  ) {
    throw new Error('Enter the HTTPS address of your private Synapse gateway, without a path.');
  }
  return clean.toLowerCase().replace(/\/$/, '');
}

export function validToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    /^[a-zA-Z0-9_-]{43}$/.test(token) &&
    new Set(token).size >= 12 &&
    !/^sk-/i.test(token)
  );
}

// Match the gateway limit even for compressed replies or absent Content-Length.
const replyLimit = 96 * 1024;
export async function readGatewayReply(response: {
  headers: Pick<Headers, 'get'>;
  body: ReadableStream<Uint8Array> | null;
}): Promise<unknown> {
  const type = response.headers.get('content-type')?.trim() || '';
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type) ||
    Number(response.headers.get('content-length')) > replyLimit ||
    !response.body
  ) {
    throw new Error('Invalid gateway response.');
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(replyLimit);
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > replyLimit - length) {
        void reader.cancel().catch(() => {});
        throw new Error('Gateway response too large.');
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length));
  return JSON.parse(text);
}
