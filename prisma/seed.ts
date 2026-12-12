import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set before running the Prisma seed.");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

const roles = [
  {
    name: "admin",
    description:
      "Administrative access to users, roles, and all procurement capabilities.",
  },
  {
    name: "procurement_manager",
    description:
      "Manages procurement operations, supplier relationships, and purchase orders.",
  },
  {
    name: "requester",
    description:
      "Creates and tracks the requester's own purchase requisitions.",
  },
  {
    name: "approver",
    description:
      "Reviews requisitions and records purchase-order approval decisions.",
  },
  {
    name: "receiver",
    description: "Records goods receipts and views inventory balances.",
  },
  {
    name: "catalog_manager",
    description:
      "Maintains suppliers, product categories, and the product catalogue.",
  },
];

const permissions = [
  ["users.manage", "Create, update, deactivate, and inspect user accounts."],
  ["roles.manage", "Manage roles, permissions, and role assignments."],
  ["suppliers.read", "View supplier records and supplier contacts."],
  ["suppliers.manage", "Create and update suppliers and supplier contacts."],
  ["catalog.read", "View categories, products, and supplier offers."],
  [
    "catalog.manage",
    "Create and update categories, products, and supplier offers.",
  ],
  ["requisitions.create", "Create purchase requisitions."],
  ["requisitions.read.own", "View requisitions created by the current user."],
  ["requisitions.read.all", "View all purchase requisitions."],
  ["requisitions.submit", "Submit a purchase requisition for review."],
  ["purchase_orders.read", "View purchase orders and their line items."],
  ["purchase_orders.manage", "Create and manage purchase orders."],
  ["purchase_orders.approve", "Approve or reject purchase orders."],
  ["goods_receipts.read", "View goods receipts and receipt lines."],
  ["goods_receipts.create", "Create draft goods receipts."],
  ["goods_receipts.post", "Post a goods receipt into inventory."],
  ["inventory.read", "View inventory balances and movement history."],
  ["inventory.adjust", "Record permitted inventory adjustments."],
  ["audit.read", "View audit history."],
];

const roleGrants = {
  admin: permissions.map(([code]) => code),
  procurement_manager: [
    "suppliers.read",
    "suppliers.manage",
    "catalog.read",
    "requisitions.read.all",
    "purchase_orders.read",
    "purchase_orders.manage",
    "goods_receipts.read",
    "goods_receipts.create",
    "goods_receipts.post",
    "inventory.read",
    "audit.read",
  ],
  requester: [
    "catalog.read",
    "requisitions.create",
    "requisitions.read.own",
    "requisitions.submit",
  ],
  approver: [
    "requisitions.read.all",
    "purchase_orders.read",
    "purchase_orders.approve",
  ],
  receiver: [
    "purchase_orders.read",
    "goods_receipts.read",
    "goods_receipts.create",
    "goods_receipts.post",
    "inventory.read",
  ],
  catalog_manager: [
    "suppliers.read",
    "suppliers.manage",
    "catalog.read",
    "catalog.manage",
  ],
};

async function main() {
  const roleByName = new Map();
  const permissionByCode = new Map();

  for (const role of roles) {
    const savedRole = await prisma.role.upsert({
      where: { name: role.name },
      create: { ...role, isActive: true },
      update: { description: role.description, isActive: true },
    });

    roleByName.set(role.name, savedRole);
  }

  for (const [code, description] of permissions) {
    const savedPermission = await prisma.permission.upsert({
      where: { code },
      create: { code, description },
      update: { description },
    });

    permissionByCode.set(code, savedPermission);
  }

  let grantsCreatedOrConfirmed = 0;

  for (const [roleName, permissionCodes] of Object.entries(roleGrants)) {
    const role = roleByName.get(roleName);

    for (const permissionCode of permissionCodes) {
      const permission = permissionByCode.get(permissionCode);

      if (!role || !permission) {
        throw new Error(`Invalid seed grant: ${roleName} -> ${permissionCode}`);
      }

      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: permission.id,
          },
        },
        create: {
          roleId: role.id,
          permissionId: permission.id,
        },
        update: {},
      });

      grantsCreatedOrConfirmed += 1;
    }
  }

  console.info(
    `Prisma seed complete: ${roles.length} roles, ${permissions.length} permissions, ${grantsCreatedOrConfirmed} role-permission grants.`,
  );
  console.info("No users, passwords, or refresh tokens were created.");
}

try {
  await main();
} catch (error) {
  console.error("Prisma seed failed:", error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
