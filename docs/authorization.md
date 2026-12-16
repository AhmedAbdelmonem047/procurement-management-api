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
JOIN roles AS r ON r.name = 'requester'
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

The role and permission names below are sourced from `prisma/seed.ts`. Permissions are the primary policy mechanism; roles inherit them through `role_permissions`.

| Resource / operation                         | Permission required       | Seeded roles granted that permission                           |
| -------------------------------------------- | ------------------------- | -------------------------------------------------------------- |
| Read suppliers and contacts                  | `suppliers.read`          | `admin`, `procurement_manager`, `catalog_manager`              |
| Create/update suppliers and contacts         | `suppliers.manage`        | `admin`, `procurement_manager`, `catalog_manager`              |
| Read categories, products, supplier offers   | `catalog.read`            | `admin`, `procurement_manager`, `requester`, `catalog_manager` |
| Manage categories, products, supplier offers | `catalog.manage`          | `admin`, `catalog_manager`                                     |
| Create requisitions                          | `requisitions.create`     | `admin`, `requester`                                           |
| Read own requisitions                        | `requisitions.read.own`   | `admin`, `requester`                                           |
| Read all requisitions                        | `requisitions.read.all`   | `admin`, `procurement_manager`, `approver`                     |
| Submit requisitions                          | `requisitions.submit`     | `admin`, `requester`                                           |
| Read purchase orders                         | `purchase_orders.read`    | `admin`, `procurement_manager`, `approver`, `receiver`         |
| Manage purchase orders                       | `purchase_orders.manage`  | `admin`, `procurement_manager`                                 |
| Approve/reject purchase orders               | `purchase_orders.approve` | `admin`, `approver`                                            |

For a requisition read endpoint, use `@AnyPermissions("requisitions.read.own", "requisitions.read.all")` to allow either class of reader. The service/controller must still filter the returned rows: users with only `requisitions.read.own` may see only records whose `requesterId` matches `@CurrentUser().id`; users with `requisitions.read.all` may see all records. The guard grants route access; it does not replace row-level ownership checks.

The same pattern is now applied to the supplier and catalogue controllers. Supplier and contact operations use the supplier permissions; category, product, and supplier-offer operations use the catalogue permissions. The guards enforce access at the route boundary, while services enforce record-level invariants such as active parent records and supplier/contact relationships.

## Current endpoint coverage

The supplier and catalogue modules now enforce the resource policies above:

- `suppliers.read` protects supplier and supplier-contact reads.
- `suppliers.manage` protects supplier create/update/deactivate and contact management.
- `catalog.read` protects category, product, and supplier-offer reads.
- `catalog.manage` protects category/product create/update/archive and supplier-offer management.

The suppliers, products, categories, and supplier-offer endpoints are described in [the supplier and catalogue API guide](catalog-api.md). `GET /users/me` remains the protected endpoint for verifying the current user's effective grants.

## Supplier and catalogue authorization verification

Run `npm run test:supplier-catalog` to execute the supplier and catalogue unit and HTTP suites. The HTTP suite instantiates the real supplier, contact, category, product, and supplier-offer controllers with the production JWT/role/permission guards. It checks unauthenticated access, the separation between read and manage grants, and that permissions from inactive roles are ignored. The service suite separately tests the business invariants behind those routes.

## Purchase-order operations

- `purchase_orders.manage` protects creation from an approved requisition, submission for approval, and cancellation.
- `purchase_orders.approve` protects approval and rejection.
- Approval/rejection identity is taken from `@CurrentUser()` and persisted as `approver_id`; the decision timestamp is database-generated. Cancellation records its authenticated actor in `audit_logs`.

The purchase-order controller and approval-authorization HTTP tests are part of the purchase-order workflow.
