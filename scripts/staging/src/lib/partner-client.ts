export type PartnerScenario = "SUCCESS" | "CLIENT_ERROR" | "SERVER_ERROR" | "AMBIGUOUS_TIMEOUT";
export interface SafePartnerReceipt {
  sequence: number;
  executionKey: string;
  idempotencyKey: string;
  receivedAt: string;
  scenario: PartnerScenario;
  requestBodySha256: string;
  requestBytes: number;
  responseIntent: "HTTP_200" | "HTTP_400" | "HTTP_503" | "NO_PROVABLE_RESPONSE";
}

export interface PartnerScenarioState {
  executionKey: string;
  assigned: boolean;
  scenario: PartnerScenario | null;
}

function isScenarioState(value: unknown, executionKey: string): value is PartnerScenarioState {
  if (value === null || Array.isArray(value) || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  const keys = Object.keys(candidate).sort();
  if (keys.join(",") !== "assigned,executionKey,scenario") return false;
  if (candidate.executionKey !== executionKey || typeof candidate.assigned !== "boolean") return false;
  if (candidate.assigned) {
    return candidate.scenario === "SUCCESS" || candidate.scenario === "CLIENT_ERROR" ||
      candidate.scenario === "SERVER_ERROR" || candidate.scenario === "AMBIGUOUS_TIMEOUT";
  }
  return candidate.scenario === null;
}

export class PartnerControlClient {
  constructor(
    private readonly baseUrl: URL,
    private readonly adminBearer: string,
    private readonly expectedHost: string,
    private readonly fetchImplementation: typeof fetch = fetch
  ) {
    if (baseUrl.protocol !== "https:" || baseUrl.hostname !== expectedHost) {
      throw new Error("Partner control URL must use HTTPS and the explicit expected Partner host.");
    }
  }

  async assign(executionKey: string, scenario: PartnerScenario, timeoutMs?: number): Promise<void> {
    const response = await this.fetchImplementation(new URL("/__control/scenarios", this.baseUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${this.adminBearer}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ executionKey, scenario, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
    });
    await response.arrayBuffer();
    if (response.status !== 200) throw new Error(`Partner scenario assignment failed with HTTP ${response.status}.`);
  }

  async scenario(executionKey: string): Promise<PartnerScenarioState> {
    const url = new URL("/__control/scenarios", this.baseUrl);
    url.searchParams.set("executionKey", executionKey);
    const response = await this.fetchImplementation(url, {
      headers: { authorization: `Bearer ${this.adminBearer}`, accept: "application/json" }
    });
    const parsed = await response.json() as { data?: unknown };
    if (response.status !== 200 || !isScenarioState(parsed.data, executionKey)) {
      throw new Error(`Partner scenario query failed with HTTP ${response.status}.`);
    }
    return parsed.data;
  }

  async receipts(executionKey: string): Promise<readonly SafePartnerReceipt[]> {
    const url = new URL("/__control/receipts", this.baseUrl);
    url.searchParams.set("executionKey", executionKey);
    const response = await this.fetchImplementation(url, {
      headers: { authorization: `Bearer ${this.adminBearer}`, accept: "application/json" }
    });
    const parsed = await response.json() as { data?: unknown };
    if (response.status !== 200 || !Array.isArray(parsed.data)) {
      throw new Error(`Partner receipt query failed with HTTP ${response.status}.`);
    }
    return parsed.data as SafePartnerReceipt[];
  }
}
