import { describe, expect, it } from "vitest";
import { NOT_ADMIN_ERR_MSG } from "@shared/const";
import type { TrpcContext } from "../_core/context";
import { appRouter } from "../routers";
import { visitMapQuerySchema } from "./visits";

function createTestContext(role?: "user" | "admin"): TrpcContext {
  return {
    user: role
      ? {
          id: role === "admin" ? 99 : 1,
          openId: `test-${role}`,
          name: `Test ${role}`,
          email: `${role}@example.com`,
          role,
          isActive: true,
          sessionVersion: 0,
          loginMethod: "local",
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
        }
      : null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as unknown as TrpcContext["res"],
  };
}

describe("manager map endpoints permissions & schema validation", () => {
  it("validates valid map filter queries including bounds and ISO date range", () => {
    const parsed = visitMapQuerySchema.parse({
      representativeId: 5,
      city: "الرياض",
      district: "العليا",
      purpose: "quote",
      dateFrom: "2026-11-01T00:00:00.000Z",
      dateTo: "2026-11-30T23:59:59.000Z",
      search: "شركة",
      bounds: { north: 25.1, south: 24.4, east: 47.0, west: 46.3 },
    });
    expect(parsed?.city).toBe("الرياض");
    expect(parsed?.bounds?.north).toBe(25.1);
  });

  it("rejects out-of-range coordinates in map bounds", () => {
    expect(() =>
      visitMapQuerySchema.parse({
        bounds: { north: 120, south: 24, east: 47, west: 46 },
      }),
    ).toThrow();
  });

  it("rejects unauthenticated access to managerMap and managerMapFilters", async () => {
    const caller = appRouter.createCaller(createTestContext());
    await expect(caller.visits.managerMap()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: NOT_ADMIN_ERR_MSG,
    });
    await expect(caller.visits.managerMapFilters()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: NOT_ADMIN_ERR_MSG,
    });
  });

  it("strictly forbids non-admin representatives from accessing map endpoints", async () => {
    const caller = appRouter.createCaller(createTestContext("user"));
    await expect(caller.visits.managerMap()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: NOT_ADMIN_ERR_MSG,
    });
    await expect(caller.visits.managerMapFilters()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: NOT_ADMIN_ERR_MSG,
    });
    await expect(caller.visits.backfillLocations()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: NOT_ADMIN_ERR_MSG,
    });
  });
});
