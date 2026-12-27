// Synced from @zcorw/dochub-sdk@0.2.0 (node_modules/@zcorw/dochub-sdk/dist/index.mjs).
// Run "npm run dochub:sync" to update. Do not edit manually.
// src/index.ts
var DocHubError = class extends Error {
  status;
  code;
  constructor(message, status, code = "DOCHUB_ERROR") {
    super(message);
    this.name = "DocHubError";
    this.status = status;
    this.code = code;
  }
  get isDeviceRevoked() {
    return this.code === "DEVICE_REVOKED";
  }
};
var DocHubClient = class {
  baseUrl;
  projectKey;
  fetchImpl;
  onTokensUpdated;
  accessToken;
  refreshToken;
  inflightRefresh;
  constructor(options) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.projectKey = options.projectKey;
    this.accessToken = options.accessToken;
    this.refreshToken = options.refreshToken;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.onTokensUpdated = options.onTokensUpdated;
  }
  setTokens(accessToken, refreshToken) {
    this.accessToken = accessToken;
    this.refreshToken = refreshToken;
  }
  getTokens() {
    if (!this.accessToken || !this.refreshToken) return null;
    return { accessToken: this.accessToken, refreshToken: this.refreshToken };
  }
  async health() {
    return this.request("/healthz", { method: "GET", auth: false });
  }
  device = {
    me: async () => {
      return this.request("/v1/device/me", { method: "GET", auth: true });
    }
  };
  pairing = {
    start: async (input) => {
      return this.request("/v1/pairing/start", {
        method: "POST",
        auth: false,
        body: JSON.stringify({
          deviceName: input.deviceName,
          slotKey: input.slotKey ?? "default"
        })
      });
    },
    poll: async (pollToken) => {
      return this.request("/v1/pairing/poll", {
        method: "POST",
        auth: false,
        body: JSON.stringify({ pollToken })
      });
    },
    waitForConfirmation: async (pollToken, options = {}) => {
      const intervalMs = options.intervalMs ?? 2500;
      const timeoutMs = options.timeoutMs ?? 3e5;
      const deadline = Date.now() + timeoutMs;
      while (Date.now() <= deadline) {
        if (options.signal?.aborted) {
          throw new DocHubError("Pairing poll aborted", 499, "PAIRING_ABORTED");
        }
        const result = await this.pairing.poll(pollToken);
        if (result.status === "confirmed") {
          this.setTokens(result.accessToken, result.refreshToken);
          await this.onTokensUpdated?.({
            accessToken: result.accessToken,
            refreshToken: result.refreshToken
          });
          return result;
        }
        if (result.status === "expired") {
          throw new DocHubError("Pairing short code has expired", 410, "PAIRING_EXPIRED");
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await sleep(Math.min(intervalMs, remaining), options.signal);
      }
      throw new DocHubError(
        "Timed out waiting for PC pairing confirmation",
        408,
        "PAIRING_TIMEOUT"
      );
    }
  };
  media = {
    upload: async (input) => {
      const buildForm = () => {
        const form = new FormData();
        const blob = input.file instanceof Blob ? input.file : new Blob([toArrayBuffer(input.file)], { type: input.mimeType });
        form.append("file", blob, input.filename ?? defaultFilenameForMime(input.mimeType));
        return form;
      };
      return this.request("/v1/media/upload", {
        method: "POST",
        auth: true,
        bodyFactory: buildForm
      });
    }
  };
  entries = {
    append: async (input) => {
      const idempotencyKey = input.idempotencyKey ?? createIdempotencyKey();
      return this.request("/v1/entries", {
        method: "POST",
        auth: true,
        headers: { "Idempotency-Key": idempotencyKey },
        body: JSON.stringify({
          title: input.title,
          occurredAt: input.occurredAt,
          tags: input.tags,
          slotKey: input.slotKey ?? "default",
          blocks: input.blocks,
          ...input.fields ? { fields: input.fields } : {},
          ...input.databaseSchema ? { databaseSchema: input.databaseSchema } : {}
        })
      });
    },
    list: async (options = {}) => {
      const qs = options.limit ? `?limit=${encodeURIComponent(String(options.limit))}` : "";
      return this.request(`/v1/entries${qs}`, {
        method: "GET",
        auth: true
      });
    }
  };
  async refreshTokens() {
    if (!this.refreshToken) {
      throw new DocHubError("No refresh token available", 401, "MISSING_REFRESH_TOKEN");
    }
    if (!this.inflightRefresh) {
      const currentRefresh = this.refreshToken;
      this.inflightRefresh = (async () => {
        try {
          const res = await this.rawFetch("/v1/auth/refresh", {
            method: "POST",
            auth: false,
            body: JSON.stringify({ refreshToken: currentRefresh })
          });
          if (!res.ok) {
            throw await parseErrorResponse(res);
          }
          const data = await res.json();
          const pair = {
            accessToken: data.accessToken,
            refreshToken: data.refreshToken
          };
          this.setTokens(pair.accessToken, pair.refreshToken);
          await this.onTokensUpdated?.(pair);
          return pair;
        } finally {
          this.inflightRefresh = void 0;
        }
      })();
    }
    return this.inflightRefresh;
  }
  async request(path, init) {
    let res = await this.rawFetch(path, init);
    if (res.status === 401 && init.auth && this.refreshToken) {
      const firstError = await parseErrorResponse(res);
      if (firstError.isDeviceRevoked) {
        throw firstError;
      }
      await this.refreshTokens();
      res = await this.rawFetch(path, init);
    }
    if (!res.ok) {
      throw await parseErrorResponse(res);
    }
    return await res.json();
  }
  async rawFetch(path, init) {
    const headers = {
      "X-Project-Key": this.projectKey,
      ...init.headers
    };
    const body = init.bodyFactory ? init.bodyFactory() : init.body;
    if (typeof body === "string") {
      headers["Content-Type"] = "application/json";
    }
    if (init.auth && this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    return this.fetchImpl(`${this.baseUrl}${path}`, {
      method: init.method,
      headers,
      body
    });
  }
};
async function parseErrorResponse(res) {
  let code = "HTTP_ERROR";
  let message = `DocHub request failed with HTTP ${res.status}`;
  try {
    const errBody = await res.json();
    if (errBody.code) code = errBody.code;
    if (errBody.message) message = errBody.message;
  } catch {
  }
  return new DocHubError(message, res.status, code);
}
function createIdempotencyKey() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `dk_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}
function toArrayBuffer(input) {
  if (input instanceof ArrayBuffer) return input;
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy.buffer;
}
function defaultFilenameForMime(mimeType) {
  const map = {
    "image/jpeg": "upload.jpg",
    "image/png": "upload.png",
    "image/webp": "upload.webp",
    "image/gif": "upload.gif",
    "audio/mpeg": "upload.mp3",
    "audio/mp4": "upload.m4a",
    "audio/wav": "upload.wav",
    "audio/webm": "upload.webm"
  };
  return map[mimeType.toLowerCase()] ?? "upload.bin";
}
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DocHubError("Pairing poll aborted", 499, "PAIRING_ABORTED"));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}
export {
  DocHubClient,
  DocHubError
};
