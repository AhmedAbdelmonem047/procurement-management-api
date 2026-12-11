import { z } from "zod";

import type {
  PaginatedResponse,
  PaginationMeta,
  ProductResponse,
} from "./contracts.js";

/** Runtime contract for a product returned by the example API. */
export const ProductResponseSchema: z.ZodType<ProductResponse> = z
  .object({
    id: z.number().int().positive(),
    name: z.string().min(1),
    price: z.number().nonnegative(),
  })
  .strict();

/** Runtime contract for pagination metadata. */
export const PaginationMetaSchema: z.ZodType<PaginationMeta> = z
  .object({
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    totalItems: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  })
  .strict();

/**
 * Build a response schema for a paginated collection while preserving the
 * item schema's inferred output type.
 */
export function createPaginatedResponseSchema<TItemSchema extends z.ZodType>(
  itemSchema: TItemSchema,
): z.ZodType<PaginatedResponse<z.output<TItemSchema>>> {
  return z
    .object({
      items: z.array(itemSchema),
      pagination: PaginationMetaSchema,
    })
    .strict() as z.ZodType<PaginatedResponse<z.output<TItemSchema>>>;
}
