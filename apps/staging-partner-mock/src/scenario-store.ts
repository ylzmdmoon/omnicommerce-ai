export const PARTNER_SCENARIOS = [
  "SUCCESS",
  "CLIENT_ERROR",
  "SERVER_ERROR",
  "AMBIGUOUS_TIMEOUT"
] as const;

export type PartnerScenario = (typeof PARTNER_SCENARIOS)[number];

export interface ScenarioAssignment {
  executionKey: string;
  scenario: PartnerScenario;
  timeoutMs: number | null;
}

export class ScenarioAssignmentConflictError extends Error {
  constructor() {
    super("executionKey already has a different scenario assignment.");
    this.name = "ScenarioAssignmentConflictError";
  }
}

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

export interface ScenarioStoreSnapshot {
  assignments: Record<string, ScenarioAssignment>;
  receipts: SafePartnerReceipt[];
  nextSequence: number;
}

export interface ScenarioStorePersistence {
  commit(snapshot: ScenarioStoreSnapshot): void;
  read(): ScenarioStoreSnapshot;
}

export function emptyScenarioStoreSnapshot(): ScenarioStoreSnapshot {
  return {
    assignments: {},
    receipts: [],
    nextSequence: 1
  };
}

function cloneSnapshot(snapshot: ScenarioStoreSnapshot): ScenarioStoreSnapshot {
  return {
    assignments: Object.fromEntries(
      Object.entries(snapshot.assignments).map(([key, assignment]) => [key, { ...assignment }])
    ),
    receipts: snapshot.receipts.map((receipt) => ({ ...receipt })),
    nextSequence: snapshot.nextSequence
  };
}

function snapshotsEqual(left: ScenarioStoreSnapshot, right: ScenarioStoreSnapshot): boolean {
  if (
    left.nextSequence !== right.nextSequence ||
    left.receipts.length !== right.receipts.length
  ) return false;
  const leftKeys = Object.keys(left.assignments).sort();
  const rightKeys = Object.keys(right.assignments).sort();
  if (
    leftKeys.length !== rightKeys.length ||
    leftKeys.some((key, index) => key !== rightKeys[index])
  ) return false;
  for (const key of leftKeys) {
    const leftAssignment = left.assignments[key];
    const rightAssignment = right.assignments[key];
    if (
      leftAssignment === undefined ||
      rightAssignment === undefined ||
      leftAssignment.executionKey !== rightAssignment.executionKey ||
      leftAssignment.scenario !== rightAssignment.scenario ||
      leftAssignment.timeoutMs !== rightAssignment.timeoutMs
    ) return false;
  }
  return left.receipts.every((receipt, index) => {
    const other = right.receipts[index];
    return other !== undefined &&
      receipt.sequence === other.sequence &&
      receipt.executionKey === other.executionKey &&
      receipt.idempotencyKey === other.idempotencyKey &&
      receipt.receivedAt === other.receivedAt &&
      receipt.scenario === other.scenario &&
      receipt.requestBodySha256 === other.requestBodySha256 &&
      receipt.requestBytes === other.requestBytes &&
      receipt.responseIntent === other.responseIntent;
  });
}

export class ScenarioStore {
  private snapshot: ScenarioStoreSnapshot;
  private unavailable: Error | null = null;

  constructor(
    initialSnapshot: ScenarioStoreSnapshot = emptyScenarioStoreSnapshot(),
    private readonly persistence: ScenarioStorePersistence | null = null
  ) {
    this.snapshot = cloneSnapshot(initialSnapshot);
  }

  private availableSnapshot(): ScenarioStoreSnapshot {
    if (this.unavailable !== null) throw this.unavailable;
    if (this.persistence !== null) {
      try {
        if (!snapshotsEqual(this.snapshot, this.persistence.read())) {
          throw new Error("Partner durable state differs from the active process snapshot");
        }
      } catch {
        this.unavailable = new Error("Partner durable state is unavailable or inconsistent");
        throw this.unavailable;
      }
    }
    return this.snapshot;
  }

  private commit(nextSnapshot: ScenarioStoreSnapshot): void {
    if (this.persistence === null) {
      this.snapshot = cloneSnapshot(nextSnapshot);
      return;
    }
    try {
      this.persistence.commit(nextSnapshot);
      this.snapshot = cloneSnapshot(nextSnapshot);
    } catch (error) {
      this.unavailable = new Error(
        "Partner durable state is unavailable after a failed persistence operation"
      );
      throw error;
    }
  }

  assign(assignment: ScenarioAssignment): ScenarioAssignment {
    const current = this.availableSnapshot();
    const existing = current.assignments[assignment.executionKey];
    if (existing !== undefined) {
      if (
        existing.scenario === assignment.scenario &&
        existing.timeoutMs === assignment.timeoutMs
      ) return existing;
      throw new ScenarioAssignmentConflictError();
    }
    const created = Object.freeze({ ...assignment });
    this.commit({
      ...cloneSnapshot(current),
      assignments: {
        ...current.assignments,
        [assignment.executionKey]: created
      }
    });
    return created;
  }

  assignmentFor(executionKey: string): ScenarioAssignment | null {
    const assignment = this.availableSnapshot().assignments[executionKey];
    return assignment === undefined ? null : { ...assignment };
  }

  assertAvailable(): void {
    this.availableSnapshot();
  }

  record(input: Omit<SafePartnerReceipt, "sequence">): SafePartnerReceipt {
    const current = this.availableSnapshot();
    const receipt = Object.freeze({ sequence: current.nextSequence, ...input });
    this.commit({
      ...cloneSnapshot(current),
      receipts: [...current.receipts, receipt],
      nextSequence: current.nextSequence + 1
    });
    return receipt;
  }

  receiptsFor(executionKey: string | null = null): readonly SafePartnerReceipt[] {
    return this.availableSnapshot().receipts
      .filter((receipt) => executionKey === null || receipt.executionKey === executionKey)
      .map((receipt) => ({ ...receipt }));
  }
}
