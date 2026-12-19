# Authentication and authorization

## Request execution

The application registers three global guards in this order:

1. `JwtAuthGuard` requires a valid `Authorization: Bearer <access-token>` header unless the controller or route is marked with `@Public()`.
2. `RolesGuard` enforces any `@Roles(...)` metadata.
3. `PermissionsGuard` enforces `@Permissions(...)` (all listed permissions) and/or `@AnyPermissions(...)` (at least one listed permission).

The access guard accepts access JWTs only. Refresh JWTs are not accepted as bearer access credentials. The guard reloads the user, active roles, and effective permissions from PostgreSQL on every request. As a result, account deactivation, role removal, role deactivation, and permission-grant changes take effect on the next API request without waiting for the access JWT to expire.

The RBAC seed creates the baseline roles and permission grants, but intentionally does not assign a role to newly registered users. For local verification, first run `npm run db:seed`, then assign the existing test account a least-privilege role in pgAdmin (adjust the email or role as needed):

```sql
INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM users AS u
JOIN roles AS r ON r.name = 'buyer'
WHERE u.email = 'buyer@example.com'
ON CONFLICT (user_id, role_id) DO NOTHING;
```

Do not automatically assign `admin` during registration. Role assignment should become a separately authorized user-administration operation.

The current principal is available through `@CurrentUser()` and has this shape:

```ts
interface AuthenticatedPrincipal {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
}
```

Authentication and health endpoints are explicitly public. All other matched HTTP routes are authenticated by default. New public routes must opt out explicitly; do not mark business routes public.

## Resource authorization policy

The baseline role matrix is defined in
`src/common/authorization/authorization.constants.ts` and applied by
`prisma/seed.ts`. Permissions are the primary policy mechanism; roles inherit
them through `role_permissions`.

| Role        | Intended responsibility                                                                                                | Key permissions                                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `admin`     | Full administrative access across the application.                                                                     | Every defined permission, including user/role management and audit reads.                                                                                                                   |
| `buyer`     | Creates and submits requisitions; maintains supplier/catalogue records; creates, submits, and cancels purchase orders. | Supplier/catalogue read and manage, requisition create/read-own/submit/cancel, and purchase-order read/manage. It does **not** receive `requisitions.approve` or `purchase_orders.approve`. |
| `approver`  | Independently reviews requisitions and purchase orders and records decisions.                                          | `requisitions.read.all`, `requisitions.approve`, purchase-order read, and `purchase_orders.approve`. It does **not** receive supplier/catalogue or purchase-order management permissions.   |
| `warehouse` | Handles goods receiving and views stock.                                                                               | Purchase-order read, goods-receipt read/create/post, and inventory read. It cannot manage or approve purchase orders.                                                                       |

The permission-to-role grants are exact and least-privilege for the three
operational roles. A user with multiple roles receives the union of their
active roles' permissions. The admin role intentionally receives every
permission.

For a requisition read endpoint, use
`@AnyPermissions("requisitions.read.own", "requisitions.read.all")` to allow
either class of reader. The service/controller must still filter the returned
rows: users with only `requisitions.read.own` may see only records whose
`requesterId` matches `@CurrentUser().id`; users with
`requisitions.read.all` may see all records. The guard grants route access; it
does not replace row-level ownership checks.

The seed migrates previous role assignments when run: `requester`,
`procurement_manager`, and `catalog_manager` assignments become `buyer`, while
`receiver` assignments become `warehouse`. Multiple legacy assignments are
merged without duplicating the resulting user-role row. Obsolete role records
are then removed, and grants for the four canonical roles are reset to the
matrix in the source constants before seeding.

## Current endpoint coverage

The supplier and catalogue modules enforce the resource policies above:

- `suppliers.read` protects supplier and supplier-contact reads.
- `suppliers.manage` protects supplier create/update/deactivate and contact management.
- `catalog.read` protects category, product, and supplier-offer reads.
- `catalog.manage` protects category/product create/update/archive and supplier-offer management.
- `requisitions.create` protects draft creation and item additions, quantity updates, and removals; `requisitions.submit` and `requisitions.cancel` protect the corresponding requester transitions.
- `requisitions.read.own` or `requisitions.read.all` protects requisition list/detail routes, with row scoping applied by the controller/service.
- `requisitions.approve` protects `POST /purchase-requisitions/:requisitionId/approve` and `/reject`.
- `purchase_orders.manage` protects purchase-order creation, submission, and cancellation.
- `purchase_orders.approve` protects purchase-order approval and rejection.

The supplier, category, product, and supplier-offer endpoints are described in
[the supplier and catalogue API guide](catalog-api.md). `GET /users/me` remains
the protected endpoint for verifying the current user's effective grants.

## Supplier and catalogue authorization verification

Run `npm run test:supplier-catalog` to execute the supplier and catalogue unit and HTTP suites. The HTTP suite instantiates the real supplier, contact, category, product, and supplier-offer controllers with the production JWT/role/permission guards. It checks unauthenticated access, the separation between read and manage grants, and that permissions from inactive roles are ignored. The service suite separately tests the business invariants behind those routes.

## Requisition approval and rejection

`requisitions.approve` is a separate permission from
`purchase_orders.approve`. The baseline `approver` and `admin` roles receive
it; `buyer` and `warehouse` do not. It protects
`POST /purchase-requisitions/:requisitionId/approve` and
`POST /purchase-requisitions/:requisitionId/reject`. The buyer receives
`requisitions.read.own`, not `requisitions.read.all`; approvers can inspect all
requisitions without receiving requester mutation permissions. The baseline
buyer and admin roles receive `requisitions.create`, `requisitions.submit`,
and `requisitions.cancel`. The controller derives the actor from the access
JWT and passes an owner filter unless the principal has read-all permission.
Only submitted requisitions can be decided, and the requester cannot decide
their own requisition. Submission, cancellation, approval, and rejection each
change the status and append the corresponding `AuditLog` event in one
transaction.

## Purchase-order operations

Purchase-order creation takes its creator ID from `@CurrentUser()` and stores
it in `purchase_orders.created_by_id`. The approval service locks the order and
rejects an approval when the acting approver is also its creator. An approval
or rejection must additionally pass the explicit state-transition matrix.

Successful creation, submission, approval, rejection, and cancellation append
an `AuditLog` event in the same transaction as the state change. Each event
records the authenticated actor, action, entity type and ID, old/new values,
and database-generated `created_at` timestamp. Approval/rejection also append
an immutable row to `purchase_order_approvals` with `approver_id` and
`decided_at`.

See [the purchase-order workflow guide](purchase-order-workflow.md) for the
role matrix, lifecycle, segregation-of-duties rule, audit event catalogue, and
test instructions.
