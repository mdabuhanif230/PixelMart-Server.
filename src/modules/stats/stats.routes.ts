import { Router, Request, Response } from "express";
import { Types } from "mongoose";
import { Order } from "../../models/order.model";
import { Product } from "../../models/product.model";
import { Review } from "../../models/review.model";
import { User } from "../../models/user.model";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifyBuyer, verifySeller } from "../../middleware/roles";

export const statsRouter = Router();

const monthKey = { $dateToString: { format: "%Y-%m", date: "$createdAt" } };
const lastSixMonths = () => {
  const keys: string[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return keys;
};

const fillMonths = (keys: string[], rows: Array<{ _id: string; [k: string]: unknown }>, fields: string[]) => {
  const map = new Map(rows.map((r) => [r._id, r]));
  return keys.map((key) => {
    const row = map.get(key);
    const out: Record<string, unknown> = { month: key };
    for (const f of fields) out[f] = row ? row[f] : 0;
    return out;
  });
};

/* ------------------------------------------------------------------ */
/* Buyer dashboard — /dashboard/buyer                                  */
/* ------------------------------------------------------------------ */
statsRouter.get(
  "/buyer",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const buyerId = new Types.ObjectId(String(req.user!._id));

    const [overview, recentOrders, reviewCount, downloadCount] = await Promise.all([
      Order.aggregate([
        { $match: { buyer: buyerId, status: "paid" } },
        {
          $group: {
            _id: null,
            totalPurchases: { $sum: 1 },
            totalSpent: { $sum: "$total" },
            totalItems: { $sum: { $sum: "$items.quantity" } },
          },
        },
      ]),
      Order.find({ buyer: buyerId }).sort({ createdAt: -1 }).limit(5).lean(),
      Review.countDocuments({ reviewer: buyerId }),
      Order.aggregate([
        { $match: { buyer: buyerId, status: "paid" } },
        { $unwind: "$items" },
        { $count: "downloadable" },
      ]),
    ]);

    res.json({
      success: true,
      stats: {
        totalPurchases: overview[0]?.totalPurchases ?? 0,
        totalSpent: overview[0]?.totalSpent ?? 0,
        totalItems: overview[0]?.totalItems ?? 0,
        downloadableProducts: downloadCount[0]?.downloadable ?? 0,
        totalReviews: reviewCount,
      },
      recentPurchases: recentOrders,
    });
  })
);

/* ------------------------------------------------------------------ */
/* Seller dashboard — /dashboard/seller                                */
/* ------------------------------------------------------------------ */
statsRouter.get(
  "/seller",
  verifyToken,
  verifySeller,
  catchAsync(async (req: Request, res: Response) => {
    const sellerId = new Types.ObjectId(String(req.user!._id));

    const [productStats, sales, monthly, bestSellers, ratingAgg] = await Promise.all([
      Product.aggregate([
        { $match: { seller: sellerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),

      // per-order sales lines belonging to this seller (paid only)
      Order.aggregate([
        { $match: { status: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.seller": sellerId } },
        {
          $group: {
            _id: null,
            gross: { $sum: "$items.gross" },
            commission: { $sum: "$items.commission" },
            net: { $sum: "$items.net" },
            orders: { $sum: 1 },
          },
        },
      ]),

      // monthly gross/net for the last 6 months — aggregation, not client math
      Order.aggregate([
        { $match: { status: "paid", "items.seller": sellerId, createdAt: { $gte: new Date(Date.now() - 180 * 864e5) } } },
        { $unwind: "$items" },
        { $match: { "items.seller": sellerId } },
        { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, gross: { $sum: "$items.gross" }, net: { $sum: "$items.net" }, orders: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),

      Product.find({ seller: sellerId, status: "approved", totalSales: { $gt: 0 } })
        .sort({ totalSales: -1 })
        .limit(5)
        .select("name thumbnail totalSales price discountPrice ratingAvg")
        .lean(),

      Product.aggregate([
        { $match: { seller: sellerId, ratingCount: { $gt: 0 } } },
        { $group: { _id: null, avgRating: { $avg: "$ratingAvg" }, rated: { $sum: "$ratingCount" } } },
      ]),
    ]);

    const byStatus: Record<string, number> = { pending: 0, approved: 0, rejected: 0, archived: 0 };
    productStats.forEach((row) => (byStatus[row._id] = row.count));

