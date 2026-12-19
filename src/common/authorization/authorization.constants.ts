/** Metadata keys shared by authorization decorators and guards. */
export const IS_PUBLIC_KEY = "authorization:is-public";
export const ROLES_KEY = "authorization:roles";
export const PERMISSIONS_KEY = "authorization:permissions";
export const ANY_PERMISSIONS_KEY = "authorization:any-permissions";

/** Canonical role names created by prisma/seed.ts. */
export const SystemRoles = {
  ADMIN: "admin",
  BUYER: "buyer",
  APPROVER: "approver",
  WAREHOUSE: "warehouse",
} as const;

/** Canonical permission codes created by prisma/seed.ts. */
export const ResourcePermissions = {
  users: {
    manage: "users.manage",
  },
  roles: {
    manage: "roles.manage",
  },
  suppliers: {
    read: "suppliers.read",
    manage: "suppliers.manage",
  },
  catalog: {
    read: "catalog.read",
    manage: "catalog.manage",
  },
  requisitions: {
    create: "requisitions.create",
    readOwn: "requisitions.read.own",
    readAll: "requisitions.read.all",
    submit: "requisitions.submit",
    cancel: "requisitions.cancel",
    approve: "requisitions.approve",
  },
  purchaseOrders: {
    read: "purchase_orders.read",
    manage: "purchase_orders.manage",
    approve: "purchase_orders.approve",
  },
  goodsReceipts: {
    read: "goods_receipts.read",
    create: "goods_receipts.create",
    post: "goods_receipts.post",
  },
  inventory: {
    read: "inventory.read",
    adjust: "inventory.adjust",
  },
  audit: {
    read: "audit.read",
  },
} as const;

/**
 * Baseline grants for the four operational roles. The admin role intentionally
 * receives every defined permission; the other roles remain least-privilege.
 */
export const DEFAULT_ROLE_PERMISSIONS = {
  [SystemRoles.ADMIN]: [
    "users.manage",
    "roles.manage",
    "suppliers.read",
    "suppliers.manage",
    "catalog.read",
    "catalog.manage",
    "requisitions.create",
    "requisitions.read.own",
    "requisitions.read.all",
    "requisitions.submit",
    "requisitions.cancel",
    "requisitions.approve",
    "purchase_orders.read",
    "purchase_orders.manage",
    "purchase_orders.approve",
    "goods_receipts.read",
    "goods_receipts.create",
    "goods_receipts.post",
    "inventory.read",
    "inventory.adjust",
    "audit.read",
  ],
  [SystemRoles.BUYER]: [
    "suppliers.read",
    "suppliers.manage",
    "catalog.read",
    "catalog.manage",
    "requisitions.create",
    "requisitions.read.own",
    "requisitions.submit",
    "requisitions.cancel",
    "purchase_orders.read",
    "purchase_orders.manage",
  ],
  [SystemRoles.APPROVER]: [
    "requisitions.read.all",
    "requisitions.approve",
    "purchase_orders.read",
    "purchase_orders.approve",
  ],
  [SystemRoles.WAREHOUSE]: [
    "purchase_orders.read",
    "goods_receipts.read",
    "goods_receipts.create",
    "goods_receipts.post",
    "inventory.read",
  ],
} as const satisfies Record<string, readonly string[]>;
