export const RETENTION_HOURS = [1, 2, 4, 8, 12, 24] as const;
export type RetentionHours = typeof RETENTION_HOURS[number];
export type Retention = RetentionHours | "10min" | "forever";
export const DEFAULT_RETENTION: Retention = 2;
export const CREDENTIAL_KEY = "nocaArena.credential";

export interface Credential {
  server: string;
  token: string;
  expiresAt: number | null;
}

export interface SecretStore {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

/** Preserve deployment prefixes and reject URLs that could disclose credentials. */
export function normalizeServer(input: string): string {
  const url = new URL(input.trim());
  const privateHttp = url.protocol === "http:" &&
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname);
  if ((url.protocol !== "https:" && !privateHttp) || url.username || url.password ||
      url.search || url.hash) {
    throw new Error("Enter an HTTPS Arena URL or an HTTP URL in 10.0.0.0/8, without credentials, query or fragment.");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export function isArenaToken(token: string): boolean {
  return /^noca_at_[A-Za-z0-9_-]{43}$/.test(token);
}

/** Expiration is absolute and is never extended by a read. */
export class CredentialStore {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly secrets: SecretStore, private readonly now = Date.now) {}

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.catch(() => undefined);
    return result;
  }

  save(server: string, token: string, hours: Retention): Promise<Credential> {
    return this.serial(async () => {
      if ((hours !== "forever" && hours !== "10min" && !RETENTION_HOURS.includes(hours)) || !isArenaToken(token)) {
        throw new Error("Invalid token or retention duration.");
      }
      const credential = { server: normalizeServer(server), token,
        expiresAt: hours === "forever" ? null : this.now() + (hours === "10min" ? 600000 : hours * 3600000) };
      await this.secrets.store(CREDENTIAL_KEY, JSON.stringify(credential));
      return credential;
    });
  }

  read(): Promise<Credential | undefined> {
    return this.serial(async () => {
      const raw = await this.secrets.get(CREDENTIAL_KEY);
      if (!raw) { return undefined; }
      try {
        const value = JSON.parse(raw) as Credential;
        const now = this.now();
        if (typeof value.server === "string" && normalizeServer(value.server) === value.server &&
            typeof value.token === "string" && isArenaToken(value.token) &&
            (value.expiresAt === null || (Number.isSafeInteger(value.expiresAt) &&
            value.expiresAt > now && value.expiresAt <= now + 24 * 3600000))) {
          return value;
        }
      } catch { /* Invalid stored record: discard it. */ }
      // Recheck in case another extension host replaced the secret.
      if (await this.secrets.get(CREDENTIAL_KEY) === raw) {
        await this.secrets.delete(CREDENTIAL_KEY);
      }
      return undefined;
    });
  }

  remove(): Promise<void> {
    return this.serial(async () => { await this.secrets.delete(CREDENTIAL_KEY); });
  }
}
