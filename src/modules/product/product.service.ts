import { Types } from "mongoose";
import { Product, IProduct } from "../../models/product.model";
import { Category } from "../../models/category.model";
import { Review } from "../../models/review.model";
import { escapeRegex, buildSort } from "../../utils/query";

export interface ProductQuery {
  q?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  fileType?: string;
  sort?: string;
  page: number;
  limit: number;
  seller?: string;
  status?: string;
}

/**
 * Challenge 1 — search + filters + sorting, all resolved on the backend
 * and composable through URL query parameters.
 * Challenge 2 — skip/limit + exact total for pagination metadata.
 */
export async function queryProducts(query: ProductQuery) {
  const filter: Record<string, unknown> = {};

  // Only approved products are public; sellers/admins may scope their own.
  if (query.seller) {
    filter.seller = new Types.ObjectId(query.seller);
    if (query.status) filter.status = query.status;
  } else {
    filter.status = "approved";
  }

  if (query.q?.trim()) {
    const rx = new RegExp(escapeRegex(query.q.trim()), "i");
    filter.$or = [{ name: rx }, { description: rx }, { tags: rx }, { sellerName: rx }, { categoryName: rx }];
  }

  if (query.category) {
    if (Types.ObjectId.isValid(query.category)) {
      filter.category = new Types.ObjectId(query.category);
    } else {
      const cat = await Category.findOne({ slug: query.category.toLowerCase() });
      if (cat) filter.category = cat._id;
      else filter.category = new Types.ObjectId(); // unknown slug → empty result
    }
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    const price: Record<string, number> = {};
    // effective price (discount if present) is not indexed separately; price filter uses base price
    if (query.minPrice !== undefined) price.$gte = query.minPrice;
    if (query.maxPrice !== undefined) price.$lte = query.maxPrice;
    filter.price = price;
  }

  if (query.minRating !== undefined) {
    filter.ratingAvg = { $gte: query.minRating };
  }

  if (query.fileType?.trim()) {
    filter.fileType = { $regex: new RegExp(`^${escapeRegex(query.fileType.trim())}$`, "i") };
  }

  const sort = buildSort(query.sort);
  if (query.sort === "rating") Object.assign(sort, { ratingAvg: -1, ratingCount: -1 });

  const [items, total] = await Promise.all([
    Product.find(filter)
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .select("-fileKey -rejectionReason -description")
      .lean(),
    Product.countDocuments(filter),
  ]);

  return {
    items,
    pagination: {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      hasMore: query.page * query.limit < total,
    },
  };
}

