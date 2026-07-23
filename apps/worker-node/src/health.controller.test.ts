import type { Response } from "express";
import { describe, expect, it, vi } from "vitest";

import { HealthController } from "./health.controller.js";
import type { WorkerService } from "./worker.service.js";

describe("worker health", () => {
  it("keeps liveness independent of dependencies", () => {
    const health = vi.fn();
    const worker = { health } as unknown as WorkerService;
    expect(new HealthController(worker).live().status).toBe("ok");
    expect(health).not.toHaveBeenCalled();
  });

  it("fails readiness when queue is unavailable", async () => {
    const worker = {
      health: vi.fn().mockResolvedValue({
        process: "ok",
        database: "ok",
        redis: "ok",
        queue: "unavailable"
      })
    } as unknown as WorkerService;
    const status = vi.fn();
    const response = { status } as unknown as Response;

    await expect(new HealthController(worker).ready(response)).resolves.toEqual({
      status: "unavailable",
      checks: {
        process: "ok",
        database: "ok",
        redis: "ok",
        queue: "unavailable"
      }
    });
    expect(status).toHaveBeenCalledWith(503);
  });
});
