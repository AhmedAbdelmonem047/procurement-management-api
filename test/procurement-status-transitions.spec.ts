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

test("requisition transition matrix permits only documented lifecycle edges", () => {
  for (const [currentStatus, nextStatuses] of Object.entries(
    REQUISITION_STATUS_TRANSITIONS,
  )) {
    for (const nextStatus of nextStatuses) {
      assert.equal(
        isAllowedStatusTransition(
          REQUISITION_STATUS_TRANSITIONS,
          currentStatus,
          nextStatus,
        ),
        true,
        `${currentStatus} -> ${nextStatus} should be allowed`,
      );
    }
  }

  for (const [currentStatus, nextStatus] of [
    ["draft", "approved"],
    ["draft", "rejected"],
    ["submitted", "draft"],
    ["approved", "cancelled"],
    ["rejected", "submitted"],
    ["cancelled", "draft"],
  ] as const) {
    assert.equal(
      isAllowedStatusTransition(
        REQUISITION_STATUS_TRANSITIONS,
        currentStatus,
        nextStatus,
      ),
      false,
      `${currentStatus} -> ${nextStatus} must be rejected`,
    );
  }

  assert.equal(
    isAllowedStatusTransition(
      REQUISITION_STATUS_TRANSITIONS,
      "submitted",
      "cancelled",
    ),
    true,
    "The requester may cancel a submitted requisition before a decision",
  );
});

test("purchase-order transition matrix permits only documented lifecycle edges", () => {
  for (const [currentStatus, nextStatuses] of Object.entries(
    PURCHASE_ORDER_STATUS_TRANSITIONS,
  )) {
    for (const nextStatus of nextStatuses) {
      assert.equal(
        isAllowedStatusTransition(
          PURCHASE_ORDER_STATUS_TRANSITIONS,
          currentStatus,
          nextStatus,
        ),
        true,
        `${currentStatus} -> ${nextStatus} should be allowed`,
      );
    }
  }

  for (const [currentStatus, nextStatus] of [
    ["draft", "approved"],
    ["draft", "issued"],
    ["pending_approval", "issued"],
    ["pending_approval", "received"],
    ["approved", "received"],
    ["issued", "cancelled"],
    ["partially_received", "cancelled"],
    ["received", "cancelled"],
    ["rejected", "pending_approval"],
    ["cancelled", "draft"],
  ] as const) {
    assert.equal(
      isAllowedStatusTransition(
        PURCHASE_ORDER_STATUS_TRANSITIONS,
        currentStatus,
        nextStatus,
      ),
      false,
      `${currentStatus} -> ${nextStatus} must be rejected`,
    );
  }
});

test("requisition transition assertion rejects invalid direct state changes", () => {
  assert.doesNotThrow(() =>
    assertAllowedRequisitionStatusTransition("draft", "submitted"),
  );
  assert.doesNotThrow(() =>
    assertAllowedRequisitionStatusTransition("submitted", "approved"),
  );
  assert.throws(
    () => assertAllowedRequisitionStatusTransition("draft", "approved"),
    ConflictException,
  );
  assert.throws(
    () => assertAllowedRequisitionStatusTransition("approved", "cancelled"),
    ConflictException,
  );
});

test("purchase-order transition assertion rejects invalid direct state changes", () => {
  assert.doesNotThrow(() =>
    assertAllowedPurchaseOrderStatusTransition("draft", "pending_approval"),
  );
  assert.doesNotThrow(() =>
    assertAllowedPurchaseOrderStatusTransition("issued", "partially_received"),
  );
  assert.throws(
    () => assertAllowedPurchaseOrderStatusTransition("draft", "received"),
    ConflictException,
  );
  assert.throws(
    () => assertAllowedPurchaseOrderStatusTransition("issued", "cancelled"),
    ConflictException,
  );
});

test("unknown statuses and same-state updates are not transitions", () => {
  assert.equal(
    isAllowedStatusTransition(
      REQUISITION_STATUS_TRANSITIONS,
      "unknown",
      "draft",
    ),
    false,
  );
  assert.equal(
    isAllowedStatusTransition(
      PURCHASE_ORDER_STATUS_TRANSITIONS,
      "draft",
      "draft",
    ),
    false,
  );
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

  const assertSqlEdgesMatch = (
    transitions: Readonly<Record<string, readonly string[]>>,
  ) => {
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
