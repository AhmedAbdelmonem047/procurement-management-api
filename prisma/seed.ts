import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import {
  DEFAULT_ROLE_PERMISSIONS,
  SystemRoles,
} from "../src/common/authorization/authorization.constants.ts";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set before running the Prisma seed.");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

const roles = [
  {
    name: SystemRoles.ADMIN,
    description: "Full administrative access across the procurement system.",
  },
  {
    name: SystemRoles.BUYER,
    description:
      "Creates requisitions and manages suppliers, catalogue data, and purchase orders.",
  },
  {
    name: SystemRoles.APPROVER,
    description:
      "Reviews requisitions and purchase orders and records approval or rejection decisions.",
  },
  {
    name: SystemRoles.WAREHOUSE,
    description:
      "Receives goods and views purchase orders and inventory balances.",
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
  ["requisitions.cancel", "Cancel an owned draft or submitted requisition."],
  [
    "requisitions.approve",
    "Approve or reject submitted purchase requisitions.",
  ],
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

const roleGrants: Record<string, readonly string[]> = DEFAULT_ROLE_PERMISSIONS;

// Migrate existing assignments from the former, more granular role names.
// Multiple legacy roles may collapse into one canonical role; createMany with
// skipDuplicates preserves a single assignment when a user already has it.
const legacyRoleTargets: Record<string, string> = {
  procurement_manager: SystemRoles.BUYER,
  requester: SystemRoles.BUYER,
  catalog_manager: SystemRoles.BUYER,
  receiver: SystemRoles.WAREHOUSE,
};

async function main() {
  const grantsCreatedOrConfirmed = await prisma.$transaction(
    async (transaction) => {
      const roleByName = new Map();
      const permissionByCode = new Map();

      for (const role of roles) {
        const savedRole = await transaction.role.upsert({
          where: { name: role.name },
          create: { ...role, isActive: true },
          update: { description: role.description, isActive: true },
        });

        roleByName.set(role.name, savedRole);
      }

      for (const [legacyName, targetName] of Object.entries(
        legacyRoleTargets,
      )) {
        const legacyRole = await transaction.role.findUnique({
          where: { name: legacyName },
          select: { id: true },
        });
        if (!legacyRole) continue;

        const targetRole = roleByName.get(targetName);
        if (!targetRole) {
          throw new Error(
            `Missing canonical role for legacy role: ${legacyName}`,
          );
        }

        const legacyAssignments = await transaction.userRole.findMany({
          where: { roleId: legacyRole.id },
          select: { userId: true },
        });
        if (legacyAssignments.length > 0) {
          await transaction.userRole.createMany({
            data: legacyAssignments.map(({ userId }) => ({
              userId,
              roleId: targetRole.id,
            })),
            skipDuplicates: true,
          });
        }

        await transaction.userRole.deleteMany({
          where: { roleId: legacyRole.id },
        });
        await transaction.role.delete({ where: { id: legacyRole.id } });
      }

      // Canonical role grants are a managed baseline, not an extension point.
      // Replace old grants atomically so obsolete permissions cannot linger.
      for (const role of roleByName.values()) {
        await transaction.rolePermission.deleteMany({
          where: { roleId: role.id },
        });
      }

      for (const [code, description] of permissions) {
        const savedPermission = await transaction.permission.upsert({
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
            throw new Error(
              `Invalid seed grant: ${roleName} -> ${permissionCode}`,
            );
          }

          await transaction.rolePermission.upsert({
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

      return grantsCreatedOrConfirmed;
    },
  );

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
