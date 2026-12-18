import "reflect-metadata";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { ConflictException } from "@nestjs/common";
import {
  assertAllowedPurchaseOrderStatusTransition,
  assertAllowedRequisitionStatusTransition,
  isAllowedStatusTransition,
  PURCHASE_ORDER_STATUS_TRANSITIONS,
  REQUISITION_STATUS_TRANSITIONS,
} from "../src/modules/procurement/status-transitions.js";

type TransitionMatrix = Readonly<Record<string, readonly string[]>>;
type TransitionAssertion = (currentStatus: string, nextStatus: string) => void;

function getKnownStatusPairs(transitions: TransitionMatrix) {
  const statuses = Object.keys(transitions);
  return statuses.flatMap((currentStatus) =>
    statuses.map((nextStatus) => ({ currentStatus, nextStatus })),
  );
}

function assertEveryAllowedPair(
  transitions: TransitionMatrix,
  assertTransition: TransitionAssertion,
): number {
  let allowed = 0;

  for (const { currentStatus, nextStatus } of getKnownStatusPairs(
    transitions,
  )) {
    if (!transitions[currentStatus].includes(nextStatus)) continue;

    allowed += 1;
    assert.equal(
      isAllowedStatusTransition(transitions, currentStatus, nextStatus),
      true,
      `${currentStatus} -> ${nextStatus} should be allowed`,
    );
    assert.doesNotThrow(
      () => assertTransition(currentStatus, nextStatus),
      `${currentStatus} -> ${nextStatus} should not throw`,
    );
  }

  return allowed;
}

function assertEveryRejectedPair(
  entityName: string,
  transitions: TransitionMatrix,
  assertTransition: TransitionAssertion,
): number {
  let rejected = 0;

  for (const { currentStatus, nextStatus } of getKnownStatusPairs(
    transitions,
  )) {
    if (transitions[currentStatus].includes(nextStatus)) continue;

    rejected += 1;
    assert.equal(
      isAllowedStatusTransition(transitions, currentStatus, nextStatus),
      false,
      `${currentStatus} -> ${nextStatus} must be rejected`,
    );
    assert.throws(
      () => assertTransition(currentStatus, nextStatus),
      (error: unknown) => {
        assert.ok(error instanceof ConflictException);
        assert.equal(error.getStatus(), 409);
        assert.equal(
          error.message,
          `Invalid ${entityName} status transition: '${currentStatus}' -> '${nextStatus}'`,
        );
        return true;
      },
      `${currentStatus} -> ${nextStatus} should throw HTTP 409 Conflict`,
    );
  }

  return rejected;
}

test("requisition transition helper accepts every documented valid edge", () => {
  const allowed = assertEveryAllowedPair(
    REQUISITION_STATUS_TRANSITIONS,
    assertAllowedRequisitionStatusTransition,
  );

  assert.equal(
    allowed,
    5,
    "The requisition workflow should expose five valid edges",
  );
});

test("requisition transition helper rejects every other known status pair", () => {
  const rejected = assertEveryRejectedPair(
    "purchase requisition",
    REQUISITION_STATUS_TRANSITIONS,
    assertAllowedRequisitionStatusTransition,
  );

  assert.equal(
    rejected,
    20,
    "Every other requisition status pair must be rejected",
  );
});

test("purchase-order transition helper accepts every documented valid edge", () => {
  const allowed = assertEveryAllowedPair(
    PURCHASE_ORDER_STATUS_TRANSITIONS,
    assertAllowedPurchaseOrderStatusTransition,
  );

  assert.equal(
    allowed,
    10,
    "The purchase-order workflow should expose ten valid edges",
  );
});

test("purchase-order transition helper rejects every other known status pair", () => {
  const rejected = assertEveryRejectedPair(
    "purchase order",
    PURCHASE_ORDER_STATUS_TRANSITIONS,
    assertAllowedPurchaseOrderStatusTransition,
  );

  assert.equal(
    rejected,
    54,
    "Every other purchase-order status pair must be rejected",
  );
});

test("unknown statuses and same-state updates are rejected", () => {
  const invalidPairs = [
    ["unknown", "draft"],
    ["draft", "unknown"],
    ["unknown", "unknown"],
    ["draft", "draft"],
  ] as const;

  for (const [currentStatus, nextStatus] of invalidPairs) {
    assert.equal(
      isAllowedStatusTransition(
        REQUISITION_STATUS_TRANSITIONS,
        currentStatus,
        nextStatus,
      ),
      false,
    );
    assert.equal(
      isAllowedStatusTransition(
        PURCHASE_ORDER_STATUS_TRANSITIONS,
        currentStatus,
        nextStatus,
      ),
      false,
    );
    assert.throws(
      () => assertAllowedRequisitionStatusTransition(currentStatus, nextStatus),
      ConflictException,
    );
    assert.throws(
      () =>
        assertAllowedPurchaseOrderStatusTransition(currentStatus, nextStatus),
      ConflictException,
    );
  }
});

test("PostgreSQL migration enforces the same transition edges and draft-only inserts", async () => {
  const migration = await readFile(
    new URL(
      "../prisma/migrations/20261215_enforce_status_transitions/migration.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const normalizedSql = migration.replace(/\s+/g, " ");

  assert.match(
    normalizedSql,
    /BEFORE INSERT OR UPDATE OF status ON purchase_requisitions/,
  );
  assert.match(
    normalizedSql,
    /BEFORE INSERT OR UPDATE OF status ON purchase_orders/,
  );
  assert.match(normalizedSql, /NEW\.status <> 'draft'/);

  const assertSqlEdgesMatch = (transitions: TransitionMatrix) => {
    for (const [currentStatus, nextStatuses] of Object.entries(transitions)) {
      if (nextStatuses.length === 0) continue;

      const nextStatusPredicate =
        nextStatuses.length === 1
          ? `NEW.status = '${nextStatuses[0]}'`
          : `NEW.status IN (${nextStatuses.map((status) => `'${status}'`).join(", ")})`;
      const expectedClause = `OLD.status = '${currentStatus}' AND ${nextStatusPredicate}`;

      assert.ok(
        normalizedSql.includes(expectedClause),
        `Migration is missing transition clause: ${expectedClause}`,
      );
    }
  };

  assertSqlEdgesMatch(REQUISITION_STATUS_TRANSITIONS);
  assertSqlEdgesMatch(PURCHASE_ORDER_STATUS_TRANSITIONS);
});
