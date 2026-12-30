'use strict';

const dns = require('node:dns');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');

function parseIpv4(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

function isBlockedIpv4(ip) {
  const p = parseIpv4(ip);
  if (!p) return true;
  const [a, b] = p;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & EC2 IMDS)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && p[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (net.isIPv4(ip)) return isBlockedIpv4(ip);
  if (net.isIPv6(ip)) {
    // Reject IPv6-mapped IPv4 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
    const mappedV4 = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mappedV4) return isBlockedIpv4(mappedV4[1]);
    if (ip.startsWith('::ffff:')) return true;
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7 ULA
    if (/^fe[89ab]/.test(ip)) return true; // fe80::/10 link-local
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

function isBlockedHostnameSyntax(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  // Block single-integer decimal, hex, or octal IP obfuscations (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
  if (/^0\d+\./.test(h)) return true;
  if (net.isIP(h)) return isBlockedIp(h);
  return false;
}

async function resolveAndValidatePublicUrl(rawUrl, { lookupFn = dns.promises.lookup, allowHttp = true } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw Object.assign(new Error('Invalid URL — provide a full public http(s) URL.'), { statusCode: 400 });
  }
  const allowedProtocols = allowHttp ? ['http:', 'https:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw Object.assign(
      new Error(allowHttp ? 'Only HTTP/HTTPS URLs are allowed.' : 'Only HTTPS URLs are allowed.'),
      { statusCode: 400 }
    );
  }
  if (parsed.username || parsed.password) {
    throw Object.assign(new Error('URLs with embedded credentials are not allowed.'), { statusCode: 400 });
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostnameSyntax(host)) {
    throw Object.assign(new Error('Blocked private, loopback, or obfuscated host.'), { statusCode: 400 });
  }

  let records;
  if (net.isIP(host)) {
    records = [{ address: host, family: net.isIPv6(host) ? 6 : 4 }];
  } else {
    try {
      records = await lookupFn(host, { all: true, verbatim: true });
    } catch {
      throw Object.assign(new Error(`Could not resolve hostname "${host}".`), { statusCode: 400 });
    }
  }
  if (!Array.isArray(records) || !records.length) {
    throw Object.assign(new Error(`No DNS records found for "${host}".`), { statusCode: 400 });
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw Object.assign(
        new Error('Blocked URL: resolved to a private, loopback, link-local, or metadata IP address.'),
        { statusCode: 400 }
      );
    }
  }

  return { parsed, pinned: records[0] };
}

function pinnedRequestOnce(parsed, pinned, opts = {}) {
  const isHttps = parsed.protocol === 'https:';
  const transport = isHttps ? https : http;
  const timeoutMs = Number(opts.timeoutMs) || 10000;
  const method = String(opts.method || 'GET').toUpperCase();
  const maxBytes = Number(opts.maxBytes) || 2 * 1024 * 1024;

  return new Promise((resolve, reject) => {
    const req = transport.request(
      parsed,
      {
        method,
        headers: opts.headers || {},
        timeout: timeoutMs,
        servername: parsed.hostname.replace(/^\[|\]$/g, ''),
        lookup: (_hostname, lookupOpts, cb) => {
          if (typeof lookupOpts === 'function') {
            lookupOpts(null, pinned.address, pinned.family || 4);
            return;
          }
          if (lookupOpts && lookupOpts.all) {
            cb(null, [{ address: pinned.address, family: pinned.family || 4 }]);
            return;
          }
          cb(null, pinned.address, pinned.family || 4);
        },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size <= maxBytes) chunks.push(chunk);
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const status = res.statusCode || 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            headers: {
              get: (name) => {
                const v = res.headers[String(name || '').toLowerCase()];
                return Array.isArray(v) ? v.join(', ') : v || null;
              },
            },
            text: async () => buf.toString('utf8'),
            json: async () => JSON.parse(buf.toString('utf8')),
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    if (opts.body !== undefined && opts.body !== null) {
      req.write(opts.body);
    }
    req.end();
  });
}

async function safeFetch(rawUrl, opts = {}) {
  const { lookupFn = dns.promises.lookup, allowHttp = true, maxRedirects = 3 } = opts;
  let currentUrl = String(rawUrl || '').trim();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const { parsed, pinned } = await resolveAndValidatePublicUrl(currentUrl, { lookupFn, allowHttp });
    const res = await pinnedRequestOnce(parsed, pinned, opts);
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      if (hop === maxRedirects) {
        throw Object.assign(new Error('Too many redirects.'), { statusCode: 400 });
      }
      currentUrl = new URL(loc, parsed).toString();
      continue;
    }
    return res;
  }
  throw Object.assign(new Error('Too many redirects.'), { statusCode: 400 });
}

// Synchronous syntax-only check kept for fast unit checks and obvious literals
function isBlockedHost(hostname) {
  return isBlockedHostnameSyntax(hostname);
}

module.exports = {
  isBlockedIp,
  isBlockedHost,
  isBlockedHostnameSyntax,
  resolveAndValidatePublicUrl,
  safeFetch,
};
