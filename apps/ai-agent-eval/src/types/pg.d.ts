declare module "pg" {
  export type ClientConfig = { connectionString?: string };

  export class Client {
    constructor(config?: ClientConfig);
    connect(): Promise<void>;
    end(): Promise<void>;
    query(sql: string): Promise<unknown>;
    on(event: "notification", listener: (msg: unknown) => void): void;
    removeAllListeners(): void;
  }
}
