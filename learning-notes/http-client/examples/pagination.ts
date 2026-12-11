import { ExternalApiClient } from "../src/external-api-client.js";
import { ProductResponseSchema } from "../src/schemas.js";

/**
 * Compile-checked pagination example. It is not invoked automatically and
 * performs no network request during build or type-checking.
 */
export async function demonstratePagination(
  client: ExternalApiClient,
): Promise<void> {
  const result = await client.getPaginated(
    "categories/{categoryId}/products",
    ProductResponseSchema,
    {
      pathParams: { categoryId: "office/supplies" },
      page: 2,
      limit: 10,
      query: { sort: "name", direction: "asc" },
    },
  );

  console.log(`Received ${result.items.length} products.`);
  console.log(
    `Page ${result.pagination.page} of ${result.pagination.totalPages}.`,
  );
}
