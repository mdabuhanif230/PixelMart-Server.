import { Request } from "express";
import { Types } from "mongoose";
import { ApiError } from "./ApiError";

export interface PagedResult<T> {
  items: T[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    /** Challenge 2 aliases — same values as `page` / `limit` */
    currentPage: number;
    pageSize: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export function pagination(req: Request, defaultLimit = 12, maxLimit = 50) {
  const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
  const limit = Math.min(maxLimit, Math.max(1, Math.floor(Number(req.query.limit) || defaultLimit)));
  return { page, limit, skip: (page - 1) * limit };
}

/** Consistent pagination envelope with both current API keys and Challenge 2 keys. */
export function pageMeta(total: number, page: number, limit: number, hasMore?: boolean) {
  return {
    total,
    page,
    limit,
    currentPage: page,
    pageSize: limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    ...(hasMore === undefined ? {} : { hasMore }),
  };
}

export function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Read a query parameter as a plain string. Express's `qs` parser turns
 * `?a[b]=c` into an object and `?a=x&a=y` into an array — those must never
 * reach `.trim()` (TypeError → 500) or a Mongo filter (operator injection).
 */
export function qString(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw ApiError.badRequest(`Query parameter "${name}" must be a single string.`);
  }
  return value;
}

/** Read a query parameter as an ObjectId; 400 on anything that isn't one. */
export function qObjectId(value: unknown, name: string): Types.ObjectId | undefined {
  const s = qString(value, name);
  if (!s) return undefined;
  if (!Types.ObjectId.isValid(s)) {
    throw ApiError.badRequest(`Query parameter "${name}" must be a valid id.`);
  }
  return new Types.ObjectId(s);
}

/** Build a stable sort object from a `sort` query value. */
export function buildSort(sort?: string): Record<string, 1 | -1> {
  switch (sort) {
    // effectivePrice (discountPrice ?? price) is kept synced + indexed so
    // discounted listings sort by what buyers actually pay.
    case "price_asc":
      return { effectivePrice: 1 };
    case "price_desc":
      return { effectivePrice: -1 };
    case "popular":
      return { totalSales: -1, createdAt: -1 };
    case "rating":
      // primary key must be the rating itself — placing totalSales first
      // (via a later Object.assign) silently turned "Top Rated" into
      // "Best Selling".
      return { ratingAvg: -1, ratingCount: -1, createdAt: -1 };
    case "recent":
    default:
      return { createdAt: -1 };
  }
}

export function formatMoney(amount: number) {
  return Math.round(amount * 100) / 100;
}
