/** Metadata keys shared by authorization decorators and guards. */
export const IS_PUBLIC_KEY = "authorization:is-public";
export const ROLES_KEY = "authorization:roles";
export const PERMISSIONS_KEY = "authorization:permissions";
export const ANY_PERMISSIONS_KEY = "authorization:any-permissions";

/** Canonical role names created by prisma/seed.ts. */
export const SystemRoles = {
  admin: "admin",
  procurementManager: "procurement_manager",
  requester: "requester",
  approver: "approver",
  receiver: "receiver",
  catalogManager: "catalog_manager",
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
