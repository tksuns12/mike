// IP allowlist matching for the AI broker Worker.
// IPv4 supports CIDR (e.g. 203.0.113.0/24); IPv6 entries must be exact addresses.

export function ipAllowed(ip, cidrList) {
  if (!ip) return false;
  const cidrs = String(cidrList || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return cidrs.some((cidr) => matchCidr(ip, cidr));
}

function matchCidr(ip, cidr) {
  const isV6 = ip.includes(":") || cidr.includes(":");
  if (isV6) {
    // Best-effort: exact (normalized) match only. Corporate egress is IPv4.
    return ip.trim().toLowerCase() === cidr.split("/")[0].trim().toLowerCase();
  }
  const [base, bitsStr] = cidr.includes("/") ? cidr.split("/") : [cidr, "32"];
  const bits = Number(bitsStr);
  const a = v4ToInt(ip);
  const b = v4ToInt(base);
  if (a == null || b == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  if (bits === 0) return true;
  const mask = bits === 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

function v4ToInt(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    const x = Number(p);
    if (!Number.isInteger(x) || x < 0 || x > 255) return null;
    n = ((n << 8) | x) >>> 0;
  }
  return n >>> 0;
}
