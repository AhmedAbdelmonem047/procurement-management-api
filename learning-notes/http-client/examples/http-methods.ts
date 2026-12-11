import { z } from "zod";

import type {
  CreateProductRequest,
  ProductResponse,
  UpdateProductRequest,
} from "../src/contracts.js";
import { ExternalApiClient } from "../src/external-api-client.js";
import { ProductResponseSchema } from "../src/schemas.js";

const DeleteProductResponseSchema = z.object({
  id: z.number().int().positive(),
  deleted: z.boolean(),
});

type DeleteProductResponse = z.infer<typeof DeleteProductResponseSchema>;

/**
 * Compile-checked usage examples for typed, runtime-validated HTTP methods.
 * This function is not invoked automatically and performs no requests on build.
 */
export async function demonstrateTypedMethods(
  client: ExternalApiClient,
): Promise<void> {
  const createInput: CreateProductRequest = {
    name: "Keyboard",
    price: 1200,
  };

  const created: ProductResponse = await client.post<
    CreateProductRequest,
    ProductResponse
  >("products", createInput, { responseSchema: ProductResponseSchema });

  const fetched: ProductResponse = await client.get<ProductResponse>(
    "products/{productId}",
    {
      pathParams: { productId: created.id },
      responseSchema: ProductResponseSchema,
    },
  );

  const replaced: ProductResponse = await client.put<
    CreateProductRequest,
    ProductResponse
  >(
    "products/{productId}",
    { name: "Mechanical keyboard", price: 1800 },
    {
      pathParams: { productId: created.id },
      responseSchema: ProductResponseSchema,
    },
  );

  const updateInput: UpdateProductRequest = { price: 1600 };
  const patched: ProductResponse = await client.patch<
    UpdateProductRequest,
    ProductResponse
  >("products/{productId}", updateInput, {
    pathParams: { productId: created.id },
    responseSchema: ProductResponseSchema,
  });

  const deleted: DeleteProductResponse | undefined =
    await client.delete<DeleteProductResponse>("products/{productId}", {
      pathParams: { productId: created.id },
      responseSchema: DeleteProductResponseSchema,
    });

  // Consume the values to keep this example free of unused-variable warnings.
  void fetched;
  void replaced;
  void patched;
  void deleted;
}
