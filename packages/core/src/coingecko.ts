// @gerak/core — CoinGecko / GeckoTerminal HTTP client.
// Pro API base, header auth. The API key NEVER appears in any log, error,
// or thrown message: errors carry only method + path + HTTP status.
// No signing, no spending here — this only READS public market data.

export const CG_BASE_URL = "https://pro-api.coingecko.com/api/v3";
export const CG_NETWORK = "solana";

export interface CallRecord {
  method: string;
  path: string;
  query?: string;
  fetchedAt: Date;
  /** Free-text note, e.g. "empty in range" — never contains the API key. */
  note?: string;
}

export class CgError extends Error {
  readonly status: number;
  readonly path: string;
  constructor(method: string, path: string, status: number) {
    super(`CoinGecko ${method} ${path} -> HTTP ${status}`);
    this.name = "CgError";
    this.status = status;
    this.path = path;
  }
}

export interface CgClientOpts {
  apiKey: string;
  baseUrl?: string;
  /** Per-request timeout. Default 15_000 ms. */
  timeoutMs?: number;
  /** Retries on 429 (respects Retry-After) and on network errors. Default 3. */
  maxRetries?: number;
  /** Small gap between sequential calls, ms. Default 50. */
  gapMs?: number;
  /** Called after every HTTP call with a key-free record (for pack sources). */
  onCall?: (rec: CallRecord) => void;
}

/** Structural shape the scanner needs — lets tests inject a stub client. */
export interface CgClientLike {
  liveCalls: number;
  get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  ping(): Promise<boolean>;
  key(): Promise<unknown>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class CgClient implements CgClientLike {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly gapMs: number;
  private readonly onCall?: (rec: CallRecord) => void;
  /** Count of completed HTTP calls (for /api/health). */
  liveCalls = 0;

  constructor(opts: CgClientOpts) {
    if (!opts.apiKey) throw new Error("CgClient needs an API key (COINGECKO_API_KEY).");
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? CG_BASE_URL).replace(/\/$/, "");
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.gapMs = opts.gapMs ?? 50;
    this.onCall = opts.onCall;
  }

  /** Step 0a — sanity check before a scan. Returns true on {"gecko_says":...}. */
  async ping(): Promise<boolean> {
    const body = await this.get<Record<string, unknown>>("/ping");
    return typeof body === "object" && body !== null && "gecko_says" in body;
  }

  /** Step 0b — remaining credits / rate-limit visibility. Raw JSON, key-free. */
  async key(): Promise<unknown> {
    return this.get("/key");
  }

  async get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T> {
    const qs = new URLSearchParams();
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) qs.set(k, String(v));
      }
    }
    const q = qs.toString();
    const url = `${this.baseUrl}${path}${q ? `?${q}` : ""}`;
    const displayPath = `${path}${q ? `?${q}` : ""}`;

    let attempt = 0;
    for (;;) {
      attempt++;
      let res: Response;
      try {
        res = await fetch(url, {
          method: "GET",
          headers: { "x-cg-pro-api-key": this.apiKey, accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        // Network error / timeout — never include the error body or headers.
        if (attempt <= this.maxRetries) {
          await sleep(500 * attempt);
          continue;
        }
        throw new Error(`CoinGecko GET ${displayPath} -> network error (${err instanceof Error ? err.name : "fetch failed"})`);
      }
      this.liveCalls++;
      this.onCall?.({ method: "GET", path: displayPath, fetchedAt: new Date() });
      if (this.gapMs > 0) await sleep(this.gapMs);

      if (res.status === 429 && attempt <= this.maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "0");
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
        await sleep(Math.min(waitMs, 30_000));
        continue;
      }
      if (!res.ok) throw new CgError("GET", displayPath, res.status);
      return (await res.json()) as T;
    }
  }
}
