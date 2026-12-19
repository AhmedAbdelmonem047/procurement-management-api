import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  DEFAULT_ROLE_PERMISSIONS,
  ResourcePermissions,
  SystemRoles,
} from "../src/common/authorization/authorization.constants.js";

const permissionSet = (role: keyof typeof DEFAULT_ROLE_PERMISSIONS) =>
  new Set(DEFAULT_ROLE_PERMISSIONS[role]);

test("the application defines exactly the four operational RBAC roles", () => {
  assert.deepEqual(Object.values(SystemRoles), [
    "admin",
    "buyer",
    "approver",
    "warehouse",
  ]);
  assert.deepEqual(Object.keys(DEFAULT_ROLE_PERMISSIONS), [
    "admin",
    "buyer",
    "approver",
    "warehouse",
  ]);
});

test("admin receives every defined permission", () => {
  const permissionCodes = new Set(
    Object.values(ResourcePermissions).flatMap((group) => Object.values(group)),
  );
  assert.deepEqual(permissionSet(SystemRoles.ADMIN), permissionCodes);
});

test("buyers manage procurement but do not receive approval permission", () => {
  const buyer = permissionSet(SystemRoles.BUYER);

  assert.ok(buyer.has("purchase_orders.read"));
  assert.ok(buyer.has("purchase_orders.manage"));
  assert.ok(buyer.has("requisitions.create"));
  assert.ok(buyer.has("requisitions.submit"));
  assert.ok(buyer.has("requisitions.read.own"));
  assert.ok(buyer.has("requisitions.cancel"));
  assert.equal(buyer.has("requisitions.read.all"), false);
  assert.ok(buyer.has("suppliers.manage"));
  assert.ok(buyer.has("catalog.manage"));
  assert.equal(buyer.has("purchase_orders.approve"), false);
  assert.equal(buyer.has("requisitions.approve"), false);
  assert.equal(buyer.has("audit.read"), false);
});

test("approvers decide requisitions and purchase orders but cannot manage their lifecycles", () => {
  const approver = permissionSet(SystemRoles.APPROVER);

  assert.ok(approver.has("purchase_orders.read"));
  assert.ok(approver.has("purchase_orders.approve"));
  assert.ok(approver.has("requisitions.read.all"));
  assert.ok(approver.has("requisitions.approve"));
  assert.equal(approver.has("requisitions.create"), false);
  assert.equal(approver.has("requisitions.submit"), false);
  assert.equal(approver.has("requisitions.cancel"), false);
  assert.equal(approver.has("purchase_orders.manage"), false);
  assert.equal(approver.has("suppliers.manage"), false);
  assert.equal(approver.has("catalog.manage"), false);
});

test("warehouse users receive receiving and inventory-read capabilities only", () => {
  const warehouse = permissionSet(SystemRoles.WAREHOUSE);

  assert.ok(warehouse.has("purchase_orders.read"));
  assert.ok(warehouse.has("goods_receipts.read"));
  assert.ok(warehouse.has("goods_receipts.create"));
  assert.ok(warehouse.has("goods_receipts.post"));
  assert.ok(warehouse.has("inventory.read"));
  assert.equal(warehouse.has("purchase_orders.manage"), false);
  assert.equal(warehouse.has("purchase_orders.approve"), false);
  assert.equal(warehouse.has("requisitions.approve"), false);
  assert.equal(warehouse.has("inventory.adjust"), false);
});

test("the seed migrates legacy user assignments to buyer or warehouse", async () => {
  const seed = await readFile(
    new URL("../prisma/seed.ts", import.meta.url),
    "utf8",
  );

  assert.match(seed, /procurement_manager:\s*SystemRoles\.BUYER/);
  assert.match(seed, /requester:\s*SystemRoles\.BUYER/);
  assert.match(seed, /catalog_manager:\s*SystemRoles\.BUYER/);
  assert.match(seed, /receiver:\s*SystemRoles\.WAREHOUSE/);
  assert.match(seed, /prisma\.\$transaction\(/);
  assert.match(seed, /userRole\.createMany\([\s\S]*skipDuplicates:\s*true/);
  assert.match(seed, /rolePermission\.deleteMany/);
  assert.match(seed, /\[\s*"requisitions\.approve"\s*,/);
  assert.match(seed, /"requisitions\.cancel"/);
});
