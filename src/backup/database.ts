import { Client } from "pg";
import { BackupError } from "./reasons";
import { driverConnection, type DriverConnection } from "./logic";

const TIMEOUT_MS = 15_000;

export interface BackupQueryResult {
  rows: Array<Record<string, unknown>>;
  rowCount?: number | null;
}

export type BackupQuery = (sql: string, values?: unknown[]) => Promise<BackupQueryResult>;

export interface LockClient {
  query: BackupQuery;
  connectionParameters?: DriverConnection;
  on(event: "error", listener: (error: Error) => void): void;
  removeListener(event: "error", listener: (error: Error) => void): void;
  release(error?: Error): void | Promise<void>;
}

/** This connection has the same target and TLS settings as the app, with its own session limits. */
export async function connectBackupClient(connectionString: string): Promise<LockClient> {
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: TIMEOUT_MS,
    query_timeout: TIMEOUT_MS,
    pipeline: false,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  // pg may emit a trailing error while the socket is closing.
  client.on("error", () => undefined);
  let closing: Promise<void> | undefined;
  // pg destroys the socket if a non-pipelined query is still active.
  const release = () => closing ??= client.end().catch(() => undefined);
  client.on("end", () => {
    if (!closing) client.emit("error", new BackupError("lock-closed"));
  });

  const query: BackupQuery = async (text, values) => {
    try {
      // Pass the client deadline per query too, so a URL option cannot override it.
      const config = { text, values, query_timeout: TIMEOUT_MS };
      return await client.query(config);
    } catch (error) {
      if (error instanceof Error && error.message === "Query read timeout") {
        const timeout = new BackupError("db-timeout");
        client.emit("error", timeout);
        await release();
        throw timeout;
      }
      throw error;
    }
  };

  try {
    await client.connect();
    await query("select set_config('statement_timeout', $1, false)", [String(TIMEOUT_MS)]);
  } catch (error) {
    await release();
    throw error;
  }
  return { query, connectionParameters: driverConnection(client), on: client.on.bind(client), removeListener: client.removeListener.bind(client), release };
}
