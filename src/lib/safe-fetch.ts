// Fetching URLs the model picks, without letting it reach the server's own network.
//
// A web page can tell the model to "read http://169.254.169.254/..." or a link can redirect to
// http://localhost. Every connection here goes through a DNS lookup that refuses private,
// loopback, link-local and other non-public addresses, so the check applies to the address
// actually connected to (no DNS-rebinding gap), and every redirect hop is re-checked.

import dns from "node:dns";
import net from "node:net";
import { Agent, fetch, type Response } from "undici";

const blockList = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, including cloud metadata endpoints
  ["172.16.0.0", 12], // private (includes Docker's default networks)
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const) {
  blockList.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["64:ff9b::", 96], // NAT64
  ["64:ff9b:1::", 48], // local-use NAT64
  ["100::", 64], // discard
  ["2001::", 23], // IETF protocol assignments (Teredo, etc.)
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4: embeds an IPv4 address
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  blockList.addSubnet(address, prefix, "ipv6");
}

// Kept apart because Node matches IPv4 addresses against IPv4-mapped IPv6 rules: in the main
// list, ::ffff:0:0/96 would block every IPv4 address.
const embeddedIpv4 = new net.BlockList();
embeddedIpv4.addSubnet("::", 96, "ipv6"); // IPv4-compatible (deprecated)
embeddedIpv4.addSubnet("::ffff:0:0", 96, "ipv6"); // IPv4-mapped: could point anywhere in IPv4

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !blockList.check(address, "ipv4");
  if (family === 6) return !blockList.check(address, "ipv6") && !embeddedIpv4.check(address, "ipv6");
  return false;
}

export class BlockedUrlError extends Error {}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** dns.lookup that refuses non-public addresses. Handles both the single and `all` forms. */
function publicOnlyLookup(hostname: string, options: dns.LookupOptions | number, callback: LookupCallback) {
  const opts: dns.LookupOptions = typeof options === "number" ? { family: options } : (options ?? {});
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const blocked = addresses.find((a) => !isPublicAddress(a.address));
    if (blocked || !addresses.length) {
      return callback(
        Object.assign(new BlockedUrlError(`${hostname} resolves to a private or reserved address`), {
          code: "EBLOCKED",
        }),
        "",
      );
    }
    if (opts.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}

const agent = new Agent({
  connect: { lookup: publicOnlyLookup as never, timeout: 10_000 },
  headersTimeout: 15_000,
  bodyTimeout: 15_000,
});

/** Throws BlockedUrlError unless `raw` is an http(s) URL on a public host. */
export function checkUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError("That isn't a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError("Only http and https pages can be read.");
  }
  if (url.username || url.password) throw new BlockedUrlError("URLs with credentials are not allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIP(host)) {
    // IP literals skip DNS, so check them here.
    if (!isPublicAddress(host)) throw new BlockedUrlError("That address is private or reserved.");
  } else if (host === "localhost" || /\.(localhost|local|internal|home\.arpa)$/.test(host) || !host.includes(".")) {
    throw new BlockedUrlError("That host is not on the public internet.");
  }
  return url;
}

/**
 * GET a public URL, following up to `maxRedirects` redirects and re-checking each hop.
 * The caller must read or cancel the response body.
 */
export async function safeGet(
  raw: string,
  { signal, headers, maxRedirects = 5 }: { signal?: AbortSignal; headers?: Record<string, string>; maxRedirects?: number },
): Promise<{ response: Response; url: URL }> {
  let url = checkUrl(raw);
  for (let hop = 0; ; hop++) {
    let response: Response;
    try {
      response = await fetch(url, { dispatcher: agent, redirect: "manual", signal, headers });
    } catch (err) {
      // undici reports every network failure as "fetch failed"; the cause says what happened.
      const cause = (err as { cause?: unknown }).cause;
      if (cause instanceof BlockedUrlError) throw new BlockedUrlError(cause.message);
      if (signal?.aborted || !(cause instanceof Error)) throw err;
      throw new Error(describeNetworkError(cause, url.hostname));
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop >= maxRedirects) throw new BlockedUrlError("Too many redirects.");
      url = checkUrl(new URL(location, url));
      continue;
    }
    return { response, url };
  }
}

function describeNetworkError(cause: Error & { code?: string }, host: string): string {
  switch (cause.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return `${host} could not be found.`;
    case "ECONNREFUSED":
    case "ECONNRESET":
      return `${host} refused the connection.`;
    case "UND_ERR_CONNECT_TIMEOUT":
    case "UND_ERR_HEADERS_TIMEOUT":
    case "UND_ERR_BODY_TIMEOUT":
      return `${host} took too long to respond.`;
    default:
      return cause.code?.startsWith("ERR_TLS") || cause.code?.includes("CERT")
        ? `${host} has an invalid security certificate.`
        : `Couldn't connect to ${host} (${cause.code ?? cause.message}).`;
  }
}

/** Read at most `maxBytes` of a body, then stop downloading. */
export async function readLimited(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), truncated: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= maxBytes) {
      truncated = true;
      await reader.cancel();
      break;
    }
  }
  const bytes = new Uint8Array(Math.min(size, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.length - offset);
    bytes.set(part, offset);
    offset += part.byteLength;
    if (offset >= bytes.length) break;
  }
  return { bytes, truncated };
}
