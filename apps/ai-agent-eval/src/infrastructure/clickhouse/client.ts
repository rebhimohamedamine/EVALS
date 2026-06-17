export type ClickHouseConfig = {
  url: string;
  database: string;
  username: string;
  password: string;
};

export function getClickHouseConfig(): ClickHouseConfig | null {
  const url = process.env["CLICKHOUSE_URL"]?.trim();
  if (!url) return null;
  return {
    url: url.replace(/\/+$/, ""),
    database: process.env["CLICKHOUSE_DATABASE"]?.trim() || "qwery_eval",
    username: process.env["CLICKHOUSE_USER"]?.trim() || "default",
    password: process.env["CLICKHOUSE_PASSWORD"] ?? "",
  };
}

function formatDateTime64(date: Date): string {
  return date.toISOString().replace("T", " ").replace("Z", "");
}

function formatQueryParam(value: unknown): string {
  if (value instanceof Date) {
    return formatDateTime64(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => `'${String(item).replace(/'/g, "\\'")}'`);
    return `[${items.join(",")}]`;
  }
  return String(value);
}

export class ClickHouseClient {
  constructor(private readonly config: ClickHouseConfig) {}

  async exec(query: string): Promise<void> {
    await this.request(query);
  }

  async insertJsonEachRow(params: {
    table: string;
    rows: Record<string, unknown>[];
  }): Promise<void> {
    if (params.rows.length === 0) return;
    const payload = params.rows.map((row) => JSON.stringify(row)).join("\n");
    const query = `INSERT INTO ${params.table} FORMAT JSONEachRow\n${payload}`;
    await this.request(query);
  }

  async query<T extends Record<string, unknown>>(params: {
    query: string;
    queryParams?: Record<string, unknown>;
  }): Promise<T[]> {
    const searchParams = new URLSearchParams({
      database: this.config.database,
      default_format: "JSONEachRow",
    });

    for (const [key, value] of Object.entries(params.queryParams ?? {})) {
      searchParams.set(`param_${key}`, formatQueryParam(value));
    }

    const response = await fetch(
      `${this.config.url}/?${searchParams.toString()}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          ...(this.config.username
            ? {
                Authorization:
                  "Basic " +
                  Buffer.from(
                    `${this.config.username}:${this.config.password}`,
                  ).toString("base64"),
              }
            : {}),
        },
        body: params.query,
      },
    );

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`ClickHouse query failed (${response.status}): ${message}`);
    }

    const text = (await response.text()).trim();
    if (!text) return [];
    return text
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);
  }

  private async request(query: string): Promise<void> {
    const searchParams = new URLSearchParams({
      database: this.config.database,
    });
    const response = await fetch(
      `${this.config.url}/?${searchParams.toString()}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          ...(this.config.username
            ? {
                Authorization:
                  "Basic " +
                  Buffer.from(
                    `${this.config.username}:${this.config.password}`,
                  ).toString("base64"),
              }
            : {}),
        },
        body: query,
      },
    );
    if (!response.ok) {
      const message = await response.text();
      throw new Error(`ClickHouse exec failed (${response.status}): ${message}`);
    }
  }
}

let sharedClient: ClickHouseClient | undefined;

export function getClickHouseClient(): ClickHouseClient | null {
  const config = getClickHouseConfig();
  if (!config) return null;
  sharedClient ??= new ClickHouseClient(config);
  return sharedClient;
}

export function resetClickHouseClientForTests(): void {
  sharedClient = undefined;
}
