import fs from "fs";
import path from "path";
import { Request, Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { Product } from "../../models/product.model";
import { Category } from "../../models/category.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { escapeRegex, pageMeta, pagination, qObjectId, qString } from "../../utils/query";
import { PRIVATE_DIR, UPLOADS_DIR } from "../../middleware/upload";
import { addNotifications } from "../notification/notification.service";
import { Order } from "../../models/order.model";
import {
  bestSellingProducts,
  featuredProducts,
  queryProducts,
  recentProducts,
  serializeProduct,
  trendingProducts,
} from "./product.service";

const productFields = z.object({
  name: z.string().min(3, "Product name must be at least 3 characters").max(160),
  category: z.string().min(1, "Category is required"),
  shortDescription: z.string().min(10, "Short description must be at least 10 characters").max(300),
  description: z.string().min(20, "Full description must be at least 20 characters"),
  price: z.coerce.number().min(0, "Price must be 0 or more"),
  discountPrice: z.coerce.number().min(0).optional().or(z.literal("").transform(() => undefined)),
  tags: z.string().transform((v) => v.split(",").map((t) => t.trim()).filter(Boolean)),
});

function localUrl(file?: Express.Multer.File) {
  return file ? `/uploads/${file.filename}` : undefined;
}

/** Derive file metadata from the actual upload — never from client form strings. */
function deriveFileMetadata(file: Express.Multer.File): { fileType: string; fileSize: string } {
  const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
  const ext = path.extname(safeName).replace(/^\./, "").toUpperCase();
  const mimeSubtype = file.mimetype.split("/")[1]?.split(";")[0]?.toUpperCase() ?? "";
  const fileType = ext || mimeSubtype || "FILE";

  const bytes = Number.isFinite(file.size) && file.size > 0 ? file.size : 0;
  let fileSize: string;
  if (bytes < 1024) fileSize = `${bytes} B`;
  else if (bytes < 1024 * 1024) fileSize = `${(bytes / 1024).toFixed(1)} KB`;
  else fileSize = `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return { fileType, fileSize };
}

function unlinkIfSafe(dir: string, rawName: string) {
  // basename + containment check so a poisoned DB value can never escape dir
  const filePath = path.resolve(dir, path.basename(rawName));
  if (!filePath.startsWith(path.resolve(dir) + path.sep)) return;
  fs.unlink(filePath, (err) => {
    if (err && err.code !== "ENOENT") console.error("[product] failed to remove file:", err.message);
  });
}

function cleanupProductDiskFiles(product: {
  fileKey?: string;
  thumbnail?: string;
  previews?: string[];
}) {
  if (product.fileKey) unlinkIfSafe(PRIVATE_DIR, product.fileKey);
  if (product.thumbnail?.startsWith("/uploads/")) {
    unlinkIfSafe(UPLOADS_DIR, product.thumbnail);
  }
  for (const preview of product.previews ?? []) {
    if (preview?.startsWith("/uploads/")) unlinkIfSafe(UPLOADS_DIR, preview);
  }
}

function cleanupProductFiles(files?: { [field: string]: Express.Multer.File[] }) {
  if (!files) return;
  Object.values(files).flat().forEach((f) => fs.unlink(f.path, () => undefined));
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

/** GET /api/products — Challenge 1 & 2: search + filter + sort + pagination */
export const getProducts = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = pagination(req, 12, 48);
  const q = req.query;
  const result = await queryProducts({
    q: qString(q.q, "q"),
    category: qString(q.category, "category") || qString(q.categorySlug, "categorySlug") || undefined,
    minPrice: q.minPrice !== undefined ? Number(q.minPrice) : undefined,
    maxPrice: q.maxPrice !== undefined ? Number(q.maxPrice) : undefined,
    minRating: q.minRating !== undefined ? Number(q.minRating) : undefined,
    fileType: qString(q.fileType, "fileType"),
    sort: qString(q.sort, "sort"),
    page,
    limit,
  });

  res.json({
    success: true,
    products: result.items.map(serializeProduct),
    pagination: result.pagination,
  });
});

const homeList = (fn: typeof featuredProducts) =>
  catchAsync(async (_req: Request, res: Response) => {
    const items = await fn(6);
    res.json({ success: true, products: items.map(serializeProduct) });
  });

export const getFeatured = homeList(featuredProducts);
export const getTrending = homeList(trendingProducts);
export const getRecent = homeList(recentProducts);
export const getBestSelling = homeList(bestSellingProducts);

/** GET /api/products/:id — guests see approved products; owner & admin see any status */
export const getProductById = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  if (!Types.ObjectId.isValid(id)) throw ApiError.badRequest("Invalid product id");

  const product = await Product.findById(id).select("-fileKey").lean();
  if (!product) throw ApiError.notFound("Product not found");

  const isOwner = req.user && String(product.seller) === String(req.user._id);
  const isAdmin = req.user?.role === "admin";
  if (product.status !== "approved" && !isOwner && !isAdmin) {
    throw ApiError.notFound("Product not found");
  }

  const [seller, category] = await Promise.all([
    Types.ObjectId.isValid(product.seller)
      ? Product.aggregate([
          { $match: { _id: product._id } },
          {
            $lookup: {
              from: "user",
              localField: "seller",
              foreignField: "_id",
              as: "sellerDoc",
              pipeline: [{ $project: { name: 1, image: 1, role: 1, bio: 1, createdAt: 1 } }],
            },
          },
          { $unwind: { path: "$sellerDoc", preserveNullAndEmptyArrays: true } },
        ])
      : Promise.resolve([]),
    Category.findById(product.category).select("name slug").lean(),
  ]);

  const sellerDoc = seller[0]?.sellerDoc ?? null;
  const isWishlisted =
    req.user && req.user.wishlist?.some((w) => String(w) === String(product._id));

  res.json({
    success: true,
    product: serializeProduct({
      ...product,
      sellerInfo: sellerDoc ? { ...sellerDoc, _id: String(sellerDoc._id) } : null,
      categoryName: category?.name ?? product.categoryName,
      isWishlisted: Boolean(isWishlisted),
    }),
  });
});

/* ------------------------------------------------------------------ */
/* Seller CRUD                                                         */
/* ------------------------------------------------------------------ */

/** POST /api/seller/products — new products are always saved as `pending` */
export const createProduct = catchAsync(async (req: Request, res: Response) => {
  const user = req.user!;
  const files = req.files as { [field: string]: Express.Multer.File[] } | undefined;

  try {
    const fields = productFields.parse(req.body);
    // A discount above the regular price would charge buyers MORE than the
    // catalog shows (checkout uses discountPrice whenever it's > 0).
    if (fields.discountPrice !== undefined && fields.discountPrice > fields.price) {
      throw ApiError.badRequest("Discount price must not exceed the regular price.");
    }
    const file = files?.file?.[0];
    const thumbnail = files?.thumbnail?.[0];
    const previews = files?.previews ?? [];

    if (!file) throw ApiError.badRequest("Digital product file is required.");
    if (!thumbnail) throw ApiError.badRequest("Thumbnail image is required.");

    const category = await Category.findById(fields.category).select("name slug isActive");
    if (!category || !category.isActive) throw ApiError.badRequest("Invalid category.");

    const { fileType, fileSize } = deriveFileMetadata(file);

    const product = await Product.create({
      name: fields.name,
      seller: user._id,
      category: category._id,
      categoryName: category.name,
      shortDescription: fields.shortDescription,
      description: fields.description,
      thumbnail: localUrl(thumbnail)!,
      previews: previews.map((p) => `/uploads/${p.filename}`).filter(Boolean),
      fileKey: path.basename(file.path),
      fileName: file.originalname,
      price: fields.price,
      discountPrice: fields.discountPrice,
      effectivePrice: fields.discountPrice ?? fields.price,
      tags: fields.tags,
      fileType,
      fileSize,
      sellerName: user.name,
      status: "pending",
    });

    res.status(201).json({
      success: true,
      message: "Product submitted for admin approval.",
      product: serializeProduct(product.toObject()),
    });
  } catch (error) {
    cleanupProductFiles(files);
    throw error;
  }
});

/** GET /api/seller/products — only the logged-in seller's own products */
export const getMyProducts = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = pagination(req, 10, 50);
  const filter: Record<string, unknown> = { seller: req.user!._id };
  const status = qString(req.query.status, "status");
  if (status && status !== "all") filter.status = status;
  const search = qString(req.query.q, "q");
  if (search) {
    filter.name = { $regex: escapeRegex(search), $options: "i" };
  }

  const [items, total] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("-fileKey")
      .lean(),
    Product.countDocuments(filter),
  ]);

  res.json({
    success: true,
    products: items.map(serializeProduct),
    pagination: pageMeta(total, page, limit),
  });
});

export const getMyProductById = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id }).lean();
  if (!product) throw ApiError.notFound("Product not found");
  res.json({ success: true, product: serializeProduct(product) });
});

/** PUT /api/seller/products/:id — editing key fields returns the product to `pending` */
export const updateMyProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id });
  if (!product) throw ApiError.notFound("Product not found");

  const files = req.files as { [field: string]: Express.Multer.File[] } | undefined;

  try {
    const fields = productFields.partial().parse(req.body);
    const keyChanged =
      fields.name !== undefined ||
      fields.price !== undefined ||
      fields.discountPrice !== undefined ||
      fields.category !== undefined ||
      files?.file?.[0];

    // Validate the resulting price pair (not just the patched fields) so a
    // discount can never end up above the price buyers are charged.
    const nextPrice = fields.price ?? product.price;
    const nextDiscount =
      fields.discountPrice !== undefined ? fields.discountPrice || undefined : product.discountPrice ?? undefined;
    if (nextDiscount !== undefined && nextDiscount > nextPrice) {
      throw ApiError.badRequest("Discount price must not exceed the regular price.");
    }

    if (fields.category) {
      const category = await Category.findById(fields.category).select("name");
      if (!category) throw ApiError.badRequest("Invalid category.");
      product.category = category._id;
      product.categoryName = category.name;
    }

    if (fields.name !== undefined) product.name = fields.name;
    if (fields.shortDescription !== undefined) product.shortDescription = fields.shortDescription;
    if (fields.description !== undefined) product.description = fields.description;
    if (fields.price !== undefined) product.price = fields.price;
    if (fields.discountPrice !== undefined) product.discountPrice = fields.discountPrice || undefined;
    product.effectivePrice = product.discountPrice ?? product.price;
    if (fields.tags !== undefined) product.tags = fields.tags;

    const newFile = files?.file?.[0];
    if (newFile) {
      const { fileType, fileSize } = deriveFileMetadata(newFile);
      if (product.fileKey) unlinkIfSafe(PRIVATE_DIR, product.fileKey);
      product.fileKey = path.basename(newFile.path);
      product.fileName = newFile.originalname;
      product.fileType = fileType;
      product.fileSize = fileSize;
    }
    const thumb = files?.thumbnail?.[0];
    if (thumb) product.thumbnail = localUrl(thumb)!;
    const previews = files?.previews;
    if (previews?.length) {
      product.previews = previews.map((p) => `/uploads/${p.filename}`);
    }

    if (keyChanged && product.status === "approved") {
      product.status = "pending";
      product.rejectionReason = "";
    }

    await product.save();
    res.json({
      success: true,
      message:
        keyChanged && product.status === "pending"
          ? "Product updated — re-submitted for admin approval."
          : "Product updated.",
      product: serializeProduct(product.toObject()),
    });
  } catch (error) {
    cleanupProductFiles(files);
    throw error;
  }
});

/** DELETE /api/seller/products/:id — products with sales are archived, others hard-deleted */
export const deleteMyProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id });
  if (!product) throw ApiError.notFound("Product not found");

  if (product.totalSales > 0) {
    product.status = "archived";
    await product.save();
    return res.json({ success: true, message: "Product with sales was archived instead of deleted." });
  }

  await product.deleteOne();
  cleanupProductDiskFiles(product);
  res.json({ success: true, message: "Product deleted." });
});

/** PATCH /api/products/seller/products/:id/archive — archive only the owner's product */
export const archiveMyProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findOne({ _id: req.params.id, seller: req.user!._id });
  if (!product) throw ApiError.notFound("Product not found");

  product.status = "archived";
  product.rejectionReason = "";
  await product.save();

  res.json({
    success: true,
    message: "Product archived.",
    product: serializeProduct(product.toObject()),
  });
});

/* ------------------------------------------------------------------ */
/* Admin moderation                                                    */
/* ------------------------------------------------------------------ */

/** GET /api/admin/products — every status, searchable, paginated */
export const adminGetProducts = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = pagination(req, 15, 50);
  const filter: Record<string, unknown> = {};
  const status = qString(req.query.status, "status");
  if (status && status !== "all") filter.status = status;
  const search = qString(req.query.q, "q");
  if (search) filter.name = { $regex: escapeRegex(search), $options: "i" };
  const category = qObjectId(req.query.category, "category");
  if (category) filter.category = category;

  const [items, total, byStatus] = await Promise.all([
    Product.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("-fileKey -description")
      .populate("seller", "name email")
      .lean(),
    Product.countDocuments(filter),
    Product.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);

  res.json({
    success: true,
    products: items.map((p) => ({ ...serializeProduct(p), seller: p.seller })),
    pagination: pageMeta(total, page, limit),
    byStatus,
  });
});

const moderationSchema = z.object({
  status: z.enum(["approved", "rejected", "archived", "pending"]),
  rejectionReason: z.string().max(500).optional(),
});

/** PATCH /api/admin/products/:id/status — approve / reject (reason required) / archive */
export const adminModerateProduct = catchAsync(async (req: Request, res: Response) => {
  const body = moderationSchema.parse(req.body);
  const product = await Product.findById(req.params.id);
  if (!product) throw ApiError.notFound("Product not found");

  if (body.status === "rejected" && !body.rejectionReason?.trim()) {
    throw ApiError.badRequest("A rejection reason is required.");
  }

  // Compare with the last approved content: first approval has no snapshot,
  // and description-only edits are not a meaningful product update.
  const snapshot = product.approvedSnapshot;
  const substantiveChange = Boolean(
    snapshot &&
      (snapshot.fileKey !== product.fileKey ||
        snapshot.price !== product.price ||
        snapshot.discountPrice !== (product.discountPrice ?? null) ||
        snapshot.thumbnail !== product.thumbnail)
  );

  product.status = body.status;
  product.rejectionReason = body.status === "rejected" ? body.rejectionReason!.trim() : "";
  if (body.status === "approved") {
    product.approvedSnapshot = {
      fileKey: product.fileKey,
      description: product.description,
      price: product.price,
      discountPrice: product.discountPrice ?? null,
      thumbnail: product.thumbnail,
    };
  }
  await product.save();

  // Optional 5 — notify verified buyers only when an already-approved product
  // receives a substantive update (new file, price or thumbnail).
  if (body.status === "approved" && substantiveChange) {
    const buyers = await Order.distinct("buyer", {
      status: "paid",
      "items.product": product._id,
    });
    if (buyers.length) {
      await addNotifications(
        buyers.map((buyer) => ({
          recipient: String(buyer),
          title: "Product update available",
          message: `${product.name} was updated — your copy is ready to re-download.`,
          type: "product" as const,
          href: "/dashboard/buyer/purchases",
        }))
      );
    }
  }

  res.json({
    success: true,
    message: `Product ${body.status}.`,
    product: serializeProduct(product.toObject()),
  });
});

/** GET /api/admin/products/:id — full detail for the moderation drawer */
export const adminGetProduct = catchAsync(async (req: Request, res: Response) => {
  const product = await Product.findById(req.params.id)
    .populate("seller", "name email image role")
    .lean();
  if (!product) throw ApiError.notFound("Product not found");
  res.json({ success: true, product: serializeProduct(product) });
});

/** DELETE /api/admin/products/:id — hard delete + remove private/public files */
export const adminDeleteProduct = catchAsync(async (req: Request, res: Response) => {
  if (!Types.ObjectId.isValid(req.params.id)) throw ApiError.badRequest("Invalid product id");
  const product = await Product.findById(req.params.id);
  if (!product) throw ApiError.notFound("Product not found");

  // Order items snapshot title/price/thumbnail, so purchased history intact.
  await product.deleteOne();
  cleanupProductDiskFiles(product);

  res.json({ success: true, message: "Product deleted." });
});
