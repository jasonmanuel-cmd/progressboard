export interface OutboundLogEntry {
  at: string;
  method: string;
  url: string;
  status: number | null;
  ok: boolean;
  note?: string;
}

const outboundLog: OutboundLogEntry[] = [];

export function getOutboundLog(): OutboundLogEntry[] {
  return outboundLog.slice(-200);
}

export function clearOutboundLog(): void {
  outboundLog.length = 0;
}

type AllowRule = {
  name: string;
  host: string;
  // path regex must match the full pathname
  path: RegExp;
};

const ALLOWLIST: AllowRule[] = [
  {
    name: 'github-branch',
    host: 'api.github.com',
    path: /^\/repos\/[^/]+\/[^/]+\/branches\/[^/]+$/,
  },
  {
    name: 'github-compare',
    host: 'api.github.com',
    path: /^\/repos\/[^/]+\/[^/]+\/compare\/[^/]+$/,
  },
  {
    name: 'vercel-deployments-list',
    host: 'api.vercel.com',
    path: /^\/v7\/deployments$/,
  },
  {
    name: 'vercel-deployment-get',
    host: 'api.vercel.com',
    path: /^\/v13\/deployments\/[^/]+$/,
  },
];

export function isAllowedOutbound(method: string, urlString: string): { allowed: boolean; rule?: string; reason?: string } {
  if (method.toUpperCase() !== 'GET') {
    return { allowed: false, reason: `Method ${method.toUpperCase()} is not allowed; only GET is permitted` };
  }
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return { allowed: false, reason: 'Invalid URL' };
  }
  if (url.protocol !== 'https:') {
    return { allowed: false, reason: `Protocol ${url.protocol} is not allowed; only https is permitted` };
  }
  for (const rule of ALLOWLIST) {
    if (url.host === rule.host && rule.path.test(url.pathname)) {
      return { allowed: true, rule: rule.name };
    }
  }
  return { allowed: false, reason: `No allowlist rule matches ${url.host}${url.pathname}` };
}

export interface FetchLike {
  (input: string, init?: RequestInit): Promise<Response>;
}

export async function allowedFetch(urlString: string, init: RequestInit = {}, fetchImpl: FetchLike = fetch): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const check = isAllowedOutbound(method, urlString);
  const entry: OutboundLogEntry = {
    at: new Date().toISOString(),
    method,
    url: sanitizeUrlForLog(urlString),
    status: null,
    ok: false,
  };
  if (!check.allowed) {
    entry.note = `BLOCKED: ${check.reason}`;
    outboundLog.push(entry);
    throw new Error(`Outbound request blocked: ${check.reason}`);
  }
  entry.note = `allow:${check.rule}`;
  // Bound every outbound call so one hung provider cannot stall a whole Refresh.
  const configured = Number(process.env.PB_FETCH_TIMEOUT_MS || 5000);
  const timeoutMs = Number.isFinite(configured) && configured > 0 ? configured : 5000;
  const signal = init.signal ?? AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetchImpl(urlString, { ...init, method: 'GET', signal });
    entry.status = res.status;
    entry.ok = res.ok;
    outboundLog.push(entry);
    return res;
  } catch (err) {
    entry.note = `${entry.note}; error:${err instanceof Error ? err.message : String(err)}`;
    outboundLog.push(entry);
    throw err;
  }
}

function sanitizeUrlForLog(urlString: string): string {
  try {
    const u = new URL(urlString);
    // strip query values that might be sensitive? teamId is not secret, but be conservative.
    const params = new URLSearchParams(u.search);
    for (const key of [...params.keys()]) {
      if (/token|key|secret|password|auth/i.test(key)) params.set(key, '[redacted]');
    }
    u.search = params.toString();
    return u.toString();
  } catch {
    return '[invalid-url]';
  }
}
