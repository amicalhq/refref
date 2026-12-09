import { describe, expect, it } from "vitest";
import {
  eventStatus,
  serverEventsSummary,
  type ConsoleEvent,
} from "./event-status";

const now = Date.parse("2026-10-01T12:00:00.000Z");
const hour = 3_600_000;

const event = (fields: Partial<ConsoleEvent> = {}): ConsoleEvent => ({
  id: "event-a",
  projectId: "project-a",
  createdAt: new Date(now),
  updatedAt: new Date(now),
  participantId: "participant-a",
  type: "signup",
  actorParticipantId: null,
  sourceEventId: "source-a",
  occurredAt: new Date(now - hour),
  receivedAt: new Date(now - hour),
  normalizedFacts: {},
  factsHash: "hash",
  processingState: "complete",
  processingReason: null,
  attemptCount: 1,
  nextAttemptAt: new Date(now),
  ...fields,
});

describe("eventStatus", () => {
  it("maps the processing fields to the event vocabulary", () => {
    expect(eventStatus(event())).toBe("processed");
    expect(
      eventStatus(
        event({
          processingState: "pending",
          processingReason: "awaiting_attribution",
        }),
      ),
    ).toBe("pending");
    expect(
      eventStatus(
        event({
          processingState: "pending",
          processingReason: "processing_error",
        }),
      ),
    ).toBe("retrying");
  });
});

describe("serverEventsSummary", () => {
  it("is not set up without events", () => {
    expect(serverEventsSummary([], now).status).toBe("not_set_up");
  });

  it("is connected after an event in the last 24 hours", () => {
    expect(serverEventsSummary([event()], now)).toMatchObject({
      status: "connected",
      errors: 0,
      total: 1,
    });
  });

  it("is quiet when the newest event is older than 24 hours", () => {
    const old = event({ receivedAt: new Date(now - 30 * hour) });
    expect(serverEventsSummary([old], now).status).toBe("quiet");
  });

  it("has errors when a recent event retries after a processing error", () => {
    const failing = event({
      processingState: "pending",
      processingReason: "processing_error",
    });
    expect(serverEventsSummary([event(), failing], now)).toMatchObject({
      status: "errors",
      errors: 1,
    });
  });
});
