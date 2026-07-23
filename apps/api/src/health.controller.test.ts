import type { Response } from "express";
import { describe, expect, it, vi } from "vitest";

import type { DependencyHealthService } from "./dependency-health.service.js";
import { HealthController } from "./health.controller.js";

describe("HealthController", () => {
  it("keeps liveness independent from external services", () => {
    const check = vi.fn();
    const dependencyHealth = { check } as unknown as DependencyHealthService;
    const controller = new HealthController(dependencyHealth);

    expect(controller.live()).toEqual({
      status: "ok",
      checks: { process: "ok" }
    });
    expect(check).not.toHaveBeenCalled();
  });

  it("returns an unwrapped unavailable readiness response", async () => {
    const dependencyHealth = {
      check: vi.fn().mockResolvedValue({
        database: "ok",
        redis: "unavailable",
        objectStorage: "ok"
      })
    } as unknown as DependencyHealthService;
    const controller = new HealthController(dependencyHealth);
    const status = vi.fn();
    const response = { status } as unknown as Response;

    await expect(controller.ready(response)).resolves.toEqual({
      status: "unavailable",
      checks: {
        database: "ok",
        redis: "unavailable",
        objectStorage: "ok"
      }
    });
    expect(status).toHaveBeenCalledWith(503);
  });
});
