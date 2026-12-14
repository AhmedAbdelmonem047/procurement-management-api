import { BadRequestException } from "@nestjs/common";
import type { PaginationQueryDto } from "../dto/pagination-query.dto.js";

export interface PaginationWindow {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  sortOrder: "asc" | "desc";
}

export interface PaginatedResult<T> {
  data: T[];
  meta: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
    sortBy: string;
    sortOrder: "asc" | "desc";
  };
}

export function getPaginationWindow(
  query: PaginationQueryDto,
): PaginationWindow {
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;

  const skip = (page - 1) * pageSize;
  if (!Number.isSafeInteger(skip)) {
    throw new BadRequestException(
      "The requested page is outside the supported range",
    );
  }

  return {
    page,
    pageSize,
    skip,
    take: pageSize,
    sortOrder: query.sortOrder ?? "asc",
  };
}

export function toPaginatedResult<T>(
  data: T[],
  totalItems: number,
  window: PaginationWindow,
  sortBy: string,
): PaginatedResult<T> {
  return {
    data,
    meta: {
      page: window.page,
      pageSize: window.pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / window.pageSize),
      sortBy,
      sortOrder: window.sortOrder,
    },
  };
}
