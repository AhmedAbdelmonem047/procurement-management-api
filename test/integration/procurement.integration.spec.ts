import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { INestApplication } from "@nestjs/common";
import { validateIntegrationRuntimeEnvironment } from "../../scripts/test-db-safety.mjs";

// Validate the database target before loading the Nest application modules.
// This also protects against direct execution outside the guarded runner.
validateIntegrationRuntimeEnvironment();

// Import database/application modules only after the fail-closed environment
// guard has confirmed that DATABASE_URL is the dedicated local test database.
const integrationDependencies = await (async () => {
  try {
    const [
      nestCore,
      appModule,
      exceptionFilter,
      serializerInterceptor,
      validationPipe,
      prismaModule,
    ] = await Promise.all([
      import("@nestjs/core"),
      import("../../dist/app.module.js"),
      import("../../dist/common/filters/api-exception.filter.js"),
      import("../../dist/common/interceptors/bigint-serializer.interceptor.js"),
      import("../../dist/common/pipes/app-validation.pipe.js"),
      import("../../dist/prisma/prisma.service.js"),
    ]);

    return {
      NestFactory: nestCore.NestFactory,
      createAppValidationPipe: validationPipe.createAppValidationPipe,
      AppModule: appModule.AppModule,
      ApiExceptionFilter: exceptionFilter.ApiExceptionFilter,
      BigIntSerializerInterceptor:
        serializerInterceptor.BigIntSerializerInterceptor,
      PrismaService: prismaModule.PrismaService,
    };
  } catch (error) {
    const detail =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.error(
      "[integration] Failed to import Nest/application dependencies:",
    );
    console.error(detail);
    throw error;
  }
})();

const {
  NestFactory,
  createAppValidationPipe,
  AppModule,
  ApiExceptionFilter,
  BigIntSerializerInterceptor,
  PrismaService,
} = integrationDependencies;

type ApiResponse = { status: number; body: unknown };
type TestUser = {
  id: bigint;
  email: string;
  accessToken: string;
  refreshToken: string;
};
type JsonObject = Record<string, unknown>;

const testPassword = "local-integration-password-2026";
let app: INestApplication | undefined;
let prisma: InstanceType<typeof PrismaService>;
let baseUrl: string;
let buyer: TestUser;
let otherBuyer: TestUser;
let approver: TestUser;
let warehouse: TestUser;
let supplierId: bigint;
let categoryId: bigint;
let productId: bigint;

function asObject(value: unknown): JsonObject {
  assert.equal(typeof value, "object", "Expected a JSON object response");
  assert.notEqual(value, null, "Expected a non-null JSON object response");
  return value as JsonObject;
}

async function api(
  method: string,
  path: string,
  options: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });
  const responseText = await response.text();
  let body: unknown = null;
  if (responseText) {
    try {
      body = JSON.parse(responseText) as unknown;
    } catch {
      body = responseText;
    }
  }
  return { status: response.status, body };
}

function expectStatus(response: ApiResponse, status: number): JsonObject {
  assert.equal(
    response.status,
    status,
    `Expected HTTP ${status}, received ${response.status}: ${JSON.stringify(response.body)}`,
  );
  return asObject(response.body);
}

async function registerAndAssignRole(
  email: string,
  roleName: "buyer" | "approver" | "warehouse",
): Promise<TestUser> {
  const registration = expectStatus(
    await api("POST", "/auth/register", {
      body: { email: ` ${email.toUpperCase()} `, password: testPassword },
    }),
    201,
  );
  const normalizedEmail = email.toLowerCase();
  assert.equal(registration.email, normalizedEmail);
  const userId = BigInt(String(registration.id));

  const role = await prisma.role.findUnique({ where: { name: roleName } });
  assert.ok(role, `Seeded role '${roleName}' must exist`);
  await prisma.userRole.create({
    data: { userId, roleId: role.id },
  });

  const login = expectStatus(
    await api("POST", "/auth/login", {
      body: { email, password: testPassword },
    }),
    200,
  );
  assert.equal(asObject(login.user).email, normalizedEmail);
  assert.equal(login.tokenType, "Bearer");
  assert.equal(typeof login.accessToken, "string");

  return {
    id: userId,
    email: normalizedEmail,
    accessToken: String(login.accessToken),
    refreshToken: String(login.refreshToken),
  };
}

async function createSubmittedRequisition(
  targetProductId: bigint,
  quantity: number,
): Promise<bigint> {
  const draft = expectStatus(
    await api("POST", "/purchase-requisitions", {
      token: buyer.accessToken,
      body: {
        items: [{ productId: targetProductId.toString(), quantity }],
      },
    }),
    201,
  );
  const requisitionId = BigInt(String(draft.id));
  assert.equal(draft.status, "draft");

  const submitted = expectStatus(
    await api("POST", `/purchase-requisitions/${requisitionId}/submit`, {
      token: buyer.accessToken,
    }),
    200,
  );
  assert.equal(submitted.status, "submitted");
  return requisitionId;
}

async function createApprovedPurchaseOrder(
  targetProductId: bigint,
  quantity: number,
): Promise<bigint> {
  const requisitionId = await createSubmittedRequisition(
    targetProductId,
    quantity,
  );
  const approvedRequisition = expectStatus(
    await api(
      "POST",
      `/purchase-requisitions/${requisitionId.toString()}/approve`,
      {
        token: approver.accessToken,
      },
    ),
    200,
  );
  assert.equal(approvedRequisition.status, "approved");

  const requisitionAudit = await prisma.auditLog.findFirst({
    where: {
      action: "purchase_requisition.approved",
      entityType: "purchase_requisition",
      entityId: requisitionId.toString(),
    },
  });
  assert.equal(requisitionAudit?.actorId, approver.id);
  assert.deepEqual(requisitionAudit?.oldValues, { status: "submitted" });
  assert.deepEqual(requisitionAudit?.newValues, { status: "approved" });
  assert.deepEqual(requisitionAudit?.metadata, {
    requesterId: buyer.id.toString(),
  });

  const createdOrder = expectStatus(
    await api(
      "POST",
      `/purchase-requisitions/${requisitionId.toString()}/purchase-orders`,
      {
        token: buyer.accessToken,
        body: {
          supplierId: supplierId.toString(),
          items: [{ productId: targetProductId.toString(), quantity }],
        },
      },
    ),
    201,
  );
  const orderId = BigInt(String(createdOrder.id));

  const submittedForApproval = expectStatus(
    await api(
      "POST",
      `/purchase-orders/${orderId.toString()}/submit-for-approval`,
      { token: buyer.accessToken },
    ),
    200,
  );
  assert.equal(submittedForApproval.status, "pending_approval");

  const approved = expectStatus(
    await api("POST", `/purchase-orders/${orderId.toString()}/approve`, {
      token: approver.accessToken,
    }),
    200,
  );
  assert.equal(approved.status, "approved");
  const approvalDecision = await prisma.approval.findFirst({
    where: { purchaseOrderId: orderId },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
  });
  assert.equal(approvalDecision?.status, "approved");
  assert.equal(approvalDecision?.approverId, approver.id);

  return orderId;
}

before(async () => {
  try {
    app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
    app.useGlobalFilters(new ApiExceptionFilter());
    app.useGlobalInterceptors(new BigIntSerializerInterceptor());
    app.useGlobalPipes(createAppValidationPipe());

    await app.listen(0, "127.0.0.1");
    baseUrl = await app.getUrl();
    prisma = app.get(PrismaService);
    await prisma.$connect();
  } catch (error) {
    const detail =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    console.error(
      "[integration] Nest application bootstrap/database connection failed:",
    );
    console.error(detail);
    if (app) {
      await app.close().catch((closeError: unknown) => {
        console.error(
          "[integration] Failed to close partially initialized Nest app:",
          closeError,
        );
      });
      app = undefined;
    }
    throw error;
  }
});

after(async () => {
  if (app) await app.close();
});

test("registration, login, duplicate registration, and invalid credentials use PostgreSQL", async () => {
  buyer = await registerAndAssignRole("buyer@integration.example.com", "buyer");
  approver = await registerAndAssignRole(
    "approver@integration.example.com",
    "approver",
  );
  warehouse = await registerAndAssignRole(
    "warehouse@integration.example.com",
    "warehouse",
  );
  otherBuyer = await registerAndAssignRole(
    "other-buyer@integration.example.com",
    "buyer",
  );

  const duplicate = await api("POST", "/auth/register", {
    body: { email: buyer.email, password: testPassword },
  });
  assert.equal(duplicate.status, 409);

  const invalidLogin = await api("POST", "/auth/login", {
    body: { email: buyer.email, password: "incorrect-password" },
  });
  assert.equal(invalidLogin.status, 401);

  const persistedBuyer = await prisma.user.findUnique({
    where: { id: buyer.id },
    include: { userRoles: { include: { role: true } } },
  });
  assert.ok(persistedBuyer);
  assert.notEqual(persistedBuyer.passwordHash, testPassword);
  assert.ok(persistedBuyer.userRoles.some(({ role }) => role.name === "buyer"));
  const refreshSession = await prisma.refreshSession.findFirst({
    where: { userId: buyer.id },
  });
  assert.ok(refreshSession);
  assert.match(refreshSession.tokenHash, /^[a-f0-9]{64}$/);
  assert.notEqual(refreshSession.tokenHash, buyer.refreshToken);
});

test("RBAC protects supplier and catalogue endpoints while buyers can manage them", async () => {
  assert.equal((await api("GET", "/suppliers")).status, 401);
  assert.equal(
    (await api("GET", "/suppliers", { token: warehouse.accessToken })).status,
    403,
  );
  expectStatus(
    await api("GET", "/suppliers", { token: buyer.accessToken }),
    200,
  );

  const createdSupplier = expectStatus(
    await api("POST", "/suppliers", {
      token: buyer.accessToken,
      body: {
        name: "Integration Test Supplier",
        contacts: [
          {
            name: "Integration Contact",
            email: "contact@integration.example.com",
            isPrimary: true,
          },
        ],
      },
    }),
    201,
  );
  supplierId = BigInt(String(createdSupplier.id));
  assert.equal(createdSupplier.name, "Integration Test Supplier");

  const createdCategory = expectStatus(
    await api("POST", "/categories", {
      token: buyer.accessToken,
      body: {
        name: "Integration Test Category",
        description: "Created by the PostgreSQL integration suite.",
      },
    }),
    201,
  );
  categoryId = BigInt(String(createdCategory.id));

  const createdProduct = expectStatus(
    await api("POST", "/products", {
      token: buyer.accessToken,
      body: {
        sku: "INTEGRATION-PRODUCT-001",
        name: "Integration Test Product",
        categoryId: categoryId.toString(),
        unitPrice: 150.25,
      },
    }),
    201,
  );
  productId = BigInt(String(createdProduct.id));

  const createdOffer = expectStatus(
    await api("POST", `/suppliers/${supplierId}/products`, {
      token: buyer.accessToken,
      body: {
        productId: productId.toString(),
        supplierSku: "INTEGRATION-SUPPLIER-SKU-001",
        unitPrice: 132.5,
      },
    }),
    201,
  );
  assert.equal(createdOffer.supplierId, supplierId.toString());
  assert.equal(createdOffer.productId, productId.toString());

  const supplierDetail = expectStatus(
    await api("GET", `/suppliers/${supplierId}`, { token: buyer.accessToken }),
    200,
  );
  assert.equal(supplierDetail.name, "Integration Test Supplier");
  assert.equal((supplierDetail.contacts as JsonObject[]).length, 1);

  const categoryList = expectStatus(
    await api("GET", "/categories?search=Integration%20Test%20Category", {
      token: buyer.accessToken,
    }),
    200,
  );
  assert.ok(
    (categoryList.data as JsonObject[]).some(
      (row) => row.id === categoryId.toString(),
    ),
  );

  const productList = expectStatus(
    await api("GET", "/products?search=INTEGRATION-PRODUCT-001", {
      token: buyer.accessToken,
    }),
    200,
  );
  const rows = productList.data as JsonObject[];
  assert.ok(rows.some((row) => row.id === productId.toString()));

  const productDetail = expectStatus(
    await api("GET", `/products/${productId}`, { token: buyer.accessToken }),
    200,
  );
  assert.equal(productDetail.sku, "INTEGRATION-PRODUCT-001");
  assert.equal((productDetail.supplierProducts as JsonObject[]).length, 1);

  const supplierOfferDetail = expectStatus(
    await api("GET", `/suppliers/${supplierId}/products/${productId}`, {
      token: buyer.accessToken,
    }),
    200,
  );
  assert.equal(Number(supplierOfferDetail.unitPrice), 132.5);

  assert.equal(
    (await api("GET", "/products", { token: approver.accessToken })).status,
    403,
  );

  const currentUser = expectStatus(
    await api("GET", "/users/me", { token: warehouse.accessToken }),
    200,
  );
  assert.ok((currentUser.roles as string[]).includes("warehouse"));
  assert.equal(
    (
      await api("POST", "/categories", {
        token: warehouse.accessToken,
        body: { name: "Warehouse Must Not Create Categories" },
      })
    ).status,
    403,
  );
});

test("requesters create, edit, read, submit, and cancel requisitions through authenticated HTTP", async () => {
  const createdDraft = expectStatus(
    await api("POST", "/purchase-requisitions/drafts", {
      token: buyer.accessToken,
    }),
    201,
  );
  const requisitionId = BigInt(String(createdDraft.id));
  assert.equal(createdDraft.status, "draft");
  assert.equal(createdDraft.requesterId, buyer.id.toString());

  const addedLine = expectStatus(
    await api("POST", `/purchase-requisitions/${requisitionId}/items`, {
      token: buyer.accessToken,
      body: { productId: productId.toString(), quantity: 6 },
    }),
    201,
  );
  const itemId = String((addedLine.items as JsonObject[])[0]?.id);
  assert.ok(itemId);

  const removedLine = expectStatus(
    await api(
      "DELETE",
      `/purchase-requisitions/${requisitionId}/items/${itemId}`,
      { token: buyer.accessToken },
    ),
    200,
  );
  assert.equal((removedLine.items as JsonObject[]).length, 0);

  const reAddedLine = expectStatus(
    await api("POST", `/purchase-requisitions/${requisitionId}/items`, {
      token: buyer.accessToken,
      body: { productId: productId.toString(), quantity: 4 },
    }),
    201,
  );
  assert.equal((reAddedLine.items as JsonObject[]).length, 1);
  const reAddedItemId = String((reAddedLine.items as JsonObject[])[0]?.id);
  assert.ok(reAddedItemId);

  const updatedLine = expectStatus(
    await api(
      "PATCH",
      `/purchase-requisitions/${requisitionId}/items/${reAddedItemId}`,
      { token: buyer.accessToken, body: { quantity: 7 } },
    ),
    200,
  );
  const updatedItems = updatedLine.items as JsonObject[];
  assert.equal(updatedItems.length, 1);
  assert.equal(updatedItems[0]?.quantity, 7);

  const ownerRead = expectStatus(
    await api("GET", `/purchase-requisitions/${requisitionId}`, {
      token: buyer.accessToken,
    }),
    200,
  );
  assert.equal(ownerRead.requesterId, buyer.id.toString());
  assert.equal(
    (ownerRead.items as JsonObject[])[0]?.quantity,
    7,
    "The updated line quantity must be persisted before submission",
  );

  const submitted = expectStatus(
    await api("POST", `/purchase-requisitions/${requisitionId}/submit`, {
      token: buyer.accessToken,
    }),
    200,
  );
  assert.equal(submitted.status, "submitted");
  const submittedLineId = String((submitted.items as JsonObject[])[0]?.id);
  assert.ok(submittedLineId);
  assert.equal(
    (
      await api(
        "PATCH",
        `/purchase-requisitions/${requisitionId}/items/${submittedLineId}`,
        { token: buyer.accessToken, body: { quantity: 12 } },
      )
    ).status,
    409,
    "Submitted requisition lines must no longer be editable",
  );

  const submittedAudit = await prisma.auditLog.findFirst({
    where: {
      action: "purchase_requisition.submitted",
      entityType: "purchase_requisition",
      entityId: requisitionId.toString(),
    },
  });
  assert.equal(submittedAudit?.actorId, buyer.id);
  assert.deepEqual(submittedAudit?.oldValues, { status: "draft" });
  assert.deepEqual(submittedAudit?.newValues, { status: "submitted" });
  assert.deepEqual(submittedAudit?.metadata, { itemCount: 1 });

  const anotherOwnersDraft = expectStatus(
    await api("POST", "/purchase-requisitions", {
      token: otherBuyer.accessToken,
      body: { items: [{ productId: productId.toString(), quantity: 2 }] },
    }),
    201,
  );
  const otherRequisitionId = BigInt(String(anotherOwnersDraft.id));
  const otherItemId = String((anotherOwnersDraft.items as JsonObject[])[0]?.id);
  assert.ok(otherItemId);

  assert.equal(
    (
      await api("GET", `/purchase-requisitions/${otherRequisitionId}`, {
        token: buyer.accessToken,
      })
    ).status,
    404,
  );
  const buyerList = expectStatus(
    await api("GET", "/purchase-requisitions?page=1&pageSize=100", {
      token: buyer.accessToken,
    }),
    200,
  );
  const buyerRows = buyerList.data as JsonObject[];
  assert.ok(buyerRows.some((row) => row.id === requisitionId.toString()));
  assert.ok(!buyerRows.some((row) => row.id === otherRequisitionId.toString()));

  const approverRead = expectStatus(
    await api("GET", `/purchase-requisitions/${otherRequisitionId}`, {
      token: approver.accessToken,
    }),
    200,
  );
  assert.equal(approverRead.id, otherRequisitionId.toString());
  const approverList = expectStatus(
    await api("GET", "/purchase-requisitions?status=draft&pageSize=100", {
      token: approver.accessToken,
    }),
    200,
  );
  assert.ok(
    (approverList.data as JsonObject[]).some(
      (row) => row.id === otherRequisitionId.toString(),
    ),
  );

  // A buyer with requester permissions must still be unable to mutate or
  // cancel another buyer's draft. Ownership is enforced by the service layer.
  assert.equal(
    (
      await api("POST", `/purchase-requisitions/${otherRequisitionId}/items`, {
        token: buyer.accessToken,
        body: { productId: productId.toString(), quantity: 1 },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await api(
        "PATCH",
        `/purchase-requisitions/${otherRequisitionId}/items/${otherItemId}`,
        { token: buyer.accessToken, body: { quantity: 9 } },
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await api(
        "DELETE",
        `/purchase-requisitions/${otherRequisitionId}/items/${otherItemId}`,
        { token: buyer.accessToken },
      )
    ).status,
    404,
  );
  assert.equal(
    (
      await api("POST", `/purchase-requisitions/${otherRequisitionId}/submit`, {
        token: buyer.accessToken,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await api("POST", `/purchase-requisitions/${otherRequisitionId}/cancel`, {
        token: buyer.accessToken,
      })
    ).status,
    404,
  );

  const cancelledDraft = expectStatus(
    await api("POST", "/purchase-requisitions/drafts", {
      token: buyer.accessToken,
    }),
    201,
  );
  const cancelledId = BigInt(String(cancelledDraft.id));
  const cancelled = expectStatus(
    await api("POST", `/purchase-requisitions/${cancelledId}/cancel`, {
      token: buyer.accessToken,
    }),
    200,
  );
  assert.equal(cancelled.status, "cancelled");
  const cancelledAudit = await prisma.auditLog.findFirst({
    where: {
      action: "purchase_requisition.cancelled",
      entityType: "purchase_requisition",
      entityId: cancelledId.toString(),
    },
  });
  assert.equal(cancelledAudit?.actorId, buyer.id);
  assert.deepEqual(cancelledAudit?.oldValues, { status: "draft" });
  assert.deepEqual(cancelledAudit?.newValues, { status: "cancelled" });

  const submittedForCancellation = await createSubmittedRequisition(
    productId,
    1,
  );
  const cancelledSubmitted = expectStatus(
    await api(
      "POST",
      `/purchase-requisitions/${submittedForCancellation}/cancel`,
      { token: buyer.accessToken },
    ),
    200,
  );
  assert.equal(cancelledSubmitted.status, "cancelled");
  const submittedCancellationAudit = await prisma.auditLog.findFirst({
    where: {
      action: "purchase_requisition.cancelled",
      entityType: "purchase_requisition",
      entityId: submittedForCancellation.toString(),
    },
  });
  assert.equal(submittedCancellationAudit?.actorId, buyer.id);
  assert.deepEqual(submittedCancellationAudit?.oldValues, {
    status: "submitted",
  });
  assert.deepEqual(submittedCancellationAudit?.newValues, {
    status: "cancelled",
  });

  assert.equal(
    (
      await api("GET", "/purchase-requisitions", {
        token: warehouse.accessToken,
      })
    ).status,
    403,
  );
});

test("requisition rejection is permission-protected, terminal, and audited in PostgreSQL", async () => {
  const requisitionId = await createSubmittedRequisition(productId, 3);

  assert.equal(
    (
      await api("POST", `/purchase-requisitions/${requisitionId}/reject`, {
        token: buyer.accessToken,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await api("POST", `/purchase-requisitions/${requisitionId}/reject`, {
        token: warehouse.accessToken,
      })
    ).status,
    403,
  );

  const rejected = expectStatus(
    await api("POST", `/purchase-requisitions/${requisitionId}/reject`, {
      token: approver.accessToken,
    }),
    200,
  );
  assert.equal(rejected.status, "rejected");

  const persisted = await prisma.purchaseRequisition.findUnique({
    where: { id: requisitionId },
  });
  assert.equal(persisted?.status, "rejected");

  const audit = await prisma.auditLog.findFirst({
    where: {
      action: "purchase_requisition.rejected",
      entityType: "purchase_requisition",
      entityId: requisitionId.toString(),
    },
  });
  assert.equal(audit?.actorId, approver.id);
  assert.deepEqual(audit?.oldValues, { status: "submitted" });
  assert.deepEqual(audit?.newValues, { status: "rejected" });
  assert.deepEqual(audit?.metadata, {
    requesterId: buyer.id.toString(),
  });

  const purchaseOrderAttempt = await api(
    "POST",
    `/purchase-requisitions/${requisitionId}/purchase-orders`,
    {
      token: buyer.accessToken,
      body: {
        supplierId: supplierId.toString(),
        items: [{ productId: productId.toString(), quantity: 3 }],
      },
    },
  );
  assert.equal(purchaseOrderAttempt.status, 400);
});

test("PostgreSQL rolls back a requisition decision when its audit insert fails", async () => {
  const requisitionId = await createSubmittedRequisition(productId, 2);
  let functionCreated = false;
  let triggerCreated = false;

  // Remove artifacts left by an interrupted earlier run before recreating the
  // deliberate failure trigger. Cleanup below removes them after this test.
  await prisma.$executeRawUnsafe(
    "DROP TRIGGER IF EXISTS integration_test_fail_requisition_approval_audit ON public.audit_logs",
  );
  await prisma.$executeRawUnsafe(
    "DROP FUNCTION IF EXISTS public.integration_test_fail_requisition_approval_audit()",
  );

  try {
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION public.integration_test_fail_requisition_approval_audit()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $integration_test$
      BEGIN
        IF NEW.action = 'purchase_requisition.approved' THEN
          RAISE EXCEPTION 'Intentional requisition-audit integration-test failure';
        END IF;
        RETURN NEW;
      END;
      $integration_test$
    `);
    functionCreated = true;

    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER integration_test_fail_requisition_approval_audit
      BEFORE INSERT ON public.audit_logs
      FOR EACH ROW
      EXECUTE FUNCTION public.integration_test_fail_requisition_approval_audit()
    `);
    triggerCreated = true;

    const failedApproval = await api(
      "POST",
      `/purchase-requisitions/${requisitionId}/approve`,
      { token: approver.accessToken },
    );
    assert.equal(
      failedApproval.status,
      500,
      `Expected the audit trigger to abort the decision: ${JSON.stringify(failedApproval.body)}`,
    );
  } finally {
    try {
      if (triggerCreated) {
        await prisma.$executeRawUnsafe(
          "DROP TRIGGER IF EXISTS integration_test_fail_requisition_approval_audit ON public.audit_logs",
        );
      }
    } finally {
      if (functionCreated) {
        await prisma.$executeRawUnsafe(
          "DROP FUNCTION IF EXISTS public.integration_test_fail_requisition_approval_audit()",
        );
      }
    }
  }

  const persisted = await prisma.purchaseRequisition.findUnique({
    where: { id: requisitionId },
  });
  assert.equal(persisted?.status, "submitted");
  assert.equal(
    await prisma.auditLog.count({
      where: {
        action: "purchase_requisition.approved",
        entityType: "purchase_requisition",
        entityId: requisitionId.toString(),
      },
    }),
    0,
  );
});

test("concurrent requisition approval and rejection produce one decision and one audit event", async () => {
  const requisitionId = await createSubmittedRequisition(productId, 2);

  const [approvalResponse, rejectionResponse] = await Promise.all([
    api("POST", `/purchase-requisitions/${requisitionId}/approve`, {
      token: approver.accessToken,
    }),
    api("POST", `/purchase-requisitions/${requisitionId}/reject`, {
      token: approver.accessToken,
    }),
  ]);
  const statuses = [approvalResponse.status, rejectionResponse.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  const persisted = await prisma.purchaseRequisition.findUnique({
    where: { id: requisitionId },
  });
  assert.ok(["approved", "rejected"].includes(persisted?.status ?? ""));

  const decisionAuditCount = await prisma.auditLog.count({
    where: {
      entityType: "purchase_requisition",
      entityId: requisitionId.toString(),
      action: {
        in: ["purchase_requisition.approved", "purchase_requisition.rejected"],
      },
    },
  });
  assert.equal(decisionAuditCount, 1);
});

test("requisition, purchase-order approval, goods receipt, idempotency, and inventory consistency persist end to end", async () => {
  const orderId = await createApprovedPurchaseOrder(productId, 10);
  const receiptPayload = {
    supplierDeliveryReference: "INTEGRATION-DELIVERY-001",
    items: [
      {
        productId: productId.toString(),
        quantityAccepted: 8,
        quantityRejected: 2,
      },
    ],
  };
  const idempotencyKey = "integration-workflow-receipt-001";

  // Start two identical submissions before either response is received. The
  // PostgreSQL idempotency row lock must serialize the requests so only one
  // receipt and one set of stock movements can be committed.
  const [firstSubmission, concurrentReplay] = await Promise.all([
    api("POST", `/purchase-orders/${orderId}/goods-receipts`, {
      token: warehouse.accessToken,
      headers: { "idempotency-key": idempotencyKey },
      body: receiptPayload,
    }),
    api("POST", `/purchase-orders/${orderId}/goods-receipts`, {
      token: warehouse.accessToken,
      headers: { "idempotency-key": idempotencyKey },
      body: receiptPayload,
    }),
  ]);
  const receipt = expectStatus(firstSubmission, 201);
  const replay = expectStatus(concurrentReplay, 201);
  assert.equal(receipt.status, "posted");
  assert.equal(replay.id, receipt.id);
  const receiptId = String(receipt.id);

  const persistedOrder = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
  });
  assert.equal(persistedOrder?.status, "received");

  const balance = await prisma.inventoryBalance.findUnique({
    where: { productId },
  });
  assert.equal(balance?.quantityOnHand, 8n);

  const movementTotals = await prisma.inventoryMovement.aggregate({
    where: { productId },
    _sum: { quantityDelta: true },
    _count: { _all: true },
  });
  assert.equal(movementTotals._sum.quantityDelta, 8n);
  assert.equal(movementTotals._count._all, 1);

  const receiptItems = await prisma.goodsReceiptItem.findMany({
    where: { goodsReceiptId: BigInt(receiptId) },
  });
  assert.equal(receiptItems.length, 1);
  assert.equal(receiptItems[0]?.quantityAccepted, 8);
  assert.equal(receiptItems[0]?.quantityRejected, 2);

  const operation = `goods_receipt.submit:${orderId}:${warehouse.id}`;
  const idempotencyRecord = await prisma.idempotencyRecord.findFirst({
    where: { operation, idempotencyKey },
  });
  assert.equal(idempotencyRecord?.status, "completed");
  assert.equal(idempotencyRecord?.responseStatusCode, 201);

  const sequentialReplay = expectStatus(
    await api("POST", `/purchase-orders/${orderId}/goods-receipts`, {
      token: warehouse.accessToken,
      headers: { "idempotency-key": idempotencyKey },
      body: receiptPayload,
    }),
    201,
  );
  assert.equal(sequentialReplay.id, receiptId);
  assert.equal(
    await prisma.goodsReceipt.count({ where: { purchaseOrderId: orderId } }),
    1,
  );
  assert.equal(
    await prisma.inventoryMovement.count({ where: { productId } }),
    1,
  );

  const conflictingReplay = await api(
    "POST",
    `/purchase-orders/${orderId}/goods-receipts`,
    {
      token: warehouse.accessToken,
      headers: { "idempotency-key": idempotencyKey },
      body: {
        ...receiptPayload,
        items: [
          {
            productId: productId.toString(),
            quantityAccepted: 7,
            quantityRejected: 3,
          },
        ],
      },
    },
  );
  assert.equal(conflictingReplay.status, 409);
});

test("PostgreSQL rolls back receipt, inventory, order-state, audit, and idempotency writes when a movement insert fails", async () => {
  const rollbackProduct = expectStatus(
    await api("POST", "/products", {
      token: buyer.accessToken,
      body: {
        sku: "INTEGRATION-ROLLBACK-PRODUCT",
        name: "Rollback Verification Product",
        categoryId: categoryId.toString(),
        unitPrice: 25,
      },
    }),
    201,
  );
  const rollbackProductId = BigInt(String(rollbackProduct.id));

  expectStatus(
    await api("POST", `/suppliers/${supplierId}/products`, {
      token: buyer.accessToken,
      body: {
        productId: rollbackProductId.toString(),
        supplierSku: "INTEGRATION-ROLLBACK-SKU",
        unitPrice: 20,
      },
    }),
    201,
  );

  const orderId = await createApprovedPurchaseOrder(rollbackProductId, 5);
  const idempotencyKey = "integration-rollback-receipt-001";
  const operation = `goods_receipt.submit:${orderId}:${warehouse.id}`;
  const postedReceiptAuditCountBefore = await prisma.auditLog.count({
    where: { action: "goods_receipt.posted" },
  });

  let triggerCreated = false;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION public.integration_test_fail_inventory_movement()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $integration_test$
      BEGIN
        IF NEW.reference_note LIKE '%ROLLBACK-INTEGRATION-FAILURE%' THEN
          RAISE EXCEPTION 'Intentional integration-test failure';
        END IF;
        RETURN NEW;
      END;
      $integration_test$
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER integration_test_fail_inventory_movement
      BEFORE INSERT ON public.inventory_movements
      FOR EACH ROW
      EXECUTE FUNCTION public.integration_test_fail_inventory_movement()
    `);
    triggerCreated = true;

    const failedReceipt = await api(
      "POST",
      `/purchase-orders/${orderId}/goods-receipts`,
      {
        token: warehouse.accessToken,
        headers: { "idempotency-key": idempotencyKey },
        body: {
          supplierDeliveryReference: "ROLLBACK-INTEGRATION-FAILURE",
          items: [
            {
              productId: rollbackProductId.toString(),
              quantityAccepted: 3,
              quantityRejected: 0,
            },
          ],
        },
      },
    );
    assert.equal(
      failedReceipt.status,
      500,
      `Expected the test trigger to fail the transaction: ${JSON.stringify(failedReceipt.body)}`,
    );
  } finally {
    try {
      if (triggerCreated) {
        await prisma.$executeRawUnsafe(
          "DROP TRIGGER IF EXISTS integration_test_fail_inventory_movement ON public.inventory_movements",
        );
      }
    } finally {
      await prisma.$executeRawUnsafe(
        "DROP FUNCTION IF EXISTS public.integration_test_fail_inventory_movement()",
      );
    }
  }

  assert.equal(
    await prisma.goodsReceipt.count({ where: { purchaseOrderId: orderId } }),
    0,
  );
  assert.equal(
    await prisma.inventoryMovement.count({
      where: { productId: rollbackProductId },
    }),
    0,
  );
  assert.equal(
    await prisma.inventoryBalance.findUnique({
      where: { productId: rollbackProductId },
    }),
    null,
  );
  assert.equal(
    await prisma.idempotencyRecord.count({
      where: { operation, idempotencyKey },
    }),
    0,
  );
  assert.equal(
    await prisma.auditLog.count({ where: { action: "goods_receipt.posted" } }),
    postedReceiptAuditCountBefore,
  );

  const unchangedOrder = await prisma.purchaseOrder.findUnique({
    where: { id: orderId },
  });
  assert.equal(unchangedOrder?.status, "approved");
});
