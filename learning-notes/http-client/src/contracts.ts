/** Data accepted when creating a product through the learning HTTP client. */
export interface CreateProductRequest {
  name: string;
  price: number;
}

/** Data accepted when partially updating a product. */
export interface UpdateProductRequest {
  name?: string;
  price?: number;
}

/** Product data returned by the example API contract. */
export interface ProductResponse {
  id: number;
  name: string;
  price: number;
}

/** Metadata returned alongside one page of results. */
export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
}

/** Common paginated response shape used by the exercise. */
export interface PaginatedResponse<TItem> {
  items: TItem[];
  pagination: PaginationMeta;
}
