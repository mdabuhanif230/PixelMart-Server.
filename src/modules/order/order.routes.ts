import { Router, Request, Response } from "express";
import fs from "fs";
import path from "path";
import { z } from "zod";
import { Types } from "mongoose";
import { env } from "../../config/env";
import { Order } from "../../models/order.model";
import { Product } from "../../models/product.model";
import { User } from "../../models/user.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { pageMeta, pagination, qString } from "../../utils/query";
import { verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifyBuyer } from "../../middleware/roles";
import { createCheckoutSession, markOrderFailed, markOrderPaid } from "../../services/order.service";
import { getStripe, stripeConfigured } from "../../services/stripe.service";
import { PRIVATE_DIR } from "../../middleware/upload";

export const orderRouter = Router();

const checkoutSchema = z.object({
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1).max(5).optional() }))
    .min(1, "Your cart is empty.")
    .max(20),
});

/** POST /api/orders — create pending order + Stripe PaymentIntent (amounts from DB only) */
orderRouter.post(
  "/",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const body = checkoutSchema.parse(req.body);
    // Refuse checkout up front when Stripe isn't configured — otherwise an
    // order is created with an empty clientSecret and can never be paid.
    if (!stripeConfigured()) {
      throw new ApiError(503, "Payments are temporarily unavailable. Please try again later.");
    }
    const { order, clientSecret } = await createCheckoutSession(String(req.user!._id), body.items);
    res.status(201).json({
      success: true,
      order,
      clientSecret,
      publishableKey: env.stripePublishableKey,
      message: "Order created.",
    });
  })
);

/** GET /api/orders — the buyer's own orders (paginated) */
orderRouter.get(
  "/",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 10, 50);
    const filter: Record<string, unknown> = { buyer: req.user!._id };
    const status = qString(req.query.status, "status");
    if (status && status !== "all") filter.status = status;

    const [items, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);

    res.json({
      success: true,
      orders: items,
      pagination: pageMeta(total, page, limit),
    });
  })
);

/** GET /api/orders/:id — owner or admin */
orderRouter.get(
  "/:id",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    if (!Types.ObjectId.isValid(req.params.id)) throw ApiError.badRequest("Invalid order id");
    const order = await Order.findById(req.params.id).lean();
    if (!order) throw ApiError.notFound("Order not found");

    const isOwner = String(order.buyer) === String(req.user!._id);
    if (!isOwner && req.user!.role !== "admin") throw ApiError.forbidden("Not your order.");

    res.json({ success: true, order });
  })
);

/** POST /api/orders/:id/cancel — owner may cancel an unpaid order */
orderRouter.post(
  "/:id/cancel",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({ _id: req.params.id, buyer: req.user!._id });
    if (!order) throw ApiError.notFound("Order not found");
    if (order.status === "paid") throw ApiError.badRequest("A paid order cannot be cancelled.");
    if (order.status === "cancelled") return res.json({ success: true, order });

    order.status = "cancelled";
    order.payment.status = "unpaid";
    await order.save();

    // Best-effort: cancel the Stripe PaymentIntent too, otherwise the buyer
    // could still complete payment with the clientSecret issued at checkout
    // (and a late webhook would flip a cancelled order to paid).
    if (order.payment.paymentIntentId && stripeConfigured()) {
      await getStripe()
        .paymentIntents.cancel(order.payment.paymentIntentId)
        .catch((error) => console.error("[stripe] Failed to cancel intent on order cancel:", error));
    }

    res.json({ success: true, message: "Order cancelled.", order });
  })
);

/** POST /api/orders/:id/fail — records a failed payment attempt */
orderRouter.post(
  "/:id/fail",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({ _id: req.params.id, buyer: req.user!._id });
    if (!order) throw ApiError.notFound("Order not found");
    const updated = await markOrderFailed(String(order._id));
    res.json({ success: true, order: updated });
  })
);

/**
 * GET /api/orders/:id/verify — the payment success page calls this.
 * Syncs the real Stripe status with our database (works even without the webhook).
 */
orderRouter.get(
  "/:id/verify",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findOne({ _id: req.params.id, buyer: req.user!._id });
    if (!order) throw ApiError.notFound("Order not found");
    if (order.status === "paid") return res.json({ success: true, order, verified: true });

    if (order.payment.paymentIntentId && process.env.STRIPE_SECRET_KEY) {
      try {
        const { getStripe } = await import("../../services/stripe.service");
        const intent = await getStripe().paymentIntents.retrieve(order.payment.paymentIntentId);
        if (intent.status === "succeeded") {
          const charge = await getStripe()
            .charges.list({ payment_intent: intent.id, limit: 1 })
            .catch(() => null);
          const details = charge?.data?.[0]?.payment_method_details;
          const paidOrder = await markOrderPaid(
            String(order._id),
            {
              transactionId: intent.id,
              cardBrand: details?.card?.brand ?? "",
              last4: details?.card?.last4 ?? "",
            },
            { amount: intent.amount, currency: intent.currency, paymentIntentId: intent.id }
          );
          return res.json({ success: true, order: paidOrder ?? order, verified: true });
        }
        if (intent.status === "requires_payment_method") {
          order.status = "failed";
          order.payment.status = "failed";
          await order.save();
        }
      } catch (error) {
        console.error("[payment] verify failed:", error);
      }
    }

    res.json({ success: true, order, verified: false });
  })
);

/* ------------------------------------------------------------------ */
/* Downloads — private file storage, only for paid-order owners        */
/* ------------------------------------------------------------------ */

/** GET /api/orders/:id/download/:itemId */
orderRouter.get(
  "/:id/download/:itemId",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findById(req.params.id);
    if (!order) throw ApiError.notFound("Order not found");

    const isOwner = String(order.buyer) === String(req.user!._id);
    if (!isOwner && req.user!.role !== "admin") throw ApiError.forbidden("Not your order.");
    if (order.status !== "paid") throw ApiError.forbidden("Download available after successful payment.");

    const item = order.items.find((i) => String(i._id) === req.params.itemId);
    if (!item) throw ApiError.notFound("Item not found in this order.");

    const product = await Product.findById(item.product).select("fileKey fileName name");
    if (!product?.fileKey) throw ApiError.notFound("File not available.");

    // fileKey is always stored as a basename, but resolve + containment
    // check anyway so a poisoned document can never escape PRIVATE_DIR.
    const filePath = path.resolve(PRIVATE_DIR, product.fileKey);
    if (!filePath.startsWith(path.resolve(PRIVATE_DIR) + path.sep)) {
      throw ApiError.notFound("File missing from storage.");
    }
    if (!fs.existsSync(filePath)) throw ApiError.notFound("File missing from storage.");

    res.download(filePath, product.fileName || `${product.name}.zip`);
  })
);

/** GET /api/orders/downloads/recent — buyer dashboard "recent downloads" */
orderRouter.get(
  "/downloads/recent",
  verifyToken,
  verifyBuyer,
  catchAsync(async (req: Request, res: Response) => {
    const orders = await Order.find({ buyer: req.user!._id, status: "paid" })
      .sort({ "payment.paidAt": -1 })
      .limit(6)
      .lean();

    const downloads = orders.flatMap((order) =>
      order.items.map((item) => ({
        orderId: String(order._id),
        itemId: String(item._id),
        title: item.title,
        thumbnail: item.thumbnail,
        productId: String(item.product),
        purchasedAt: order.payment.paidAt ?? order.createdAt,
      }))
    );

    res.json({ success: true, downloads: downloads.slice(0, 6) });
  })
);

/* ------------------------------------------------------------------ */
/* Admin order management                                              */
/* ------------------------------------------------------------------ */

/** GET /api/admin/orders — search by order id / buyer email, filter by status */
orderRouter.get(
  "/admin/orders",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const { page, limit } = pagination(req, 15, 50);
    const filter: Record<string, unknown> = {};

    const status = qString(req.query.status, "status");
    if (status && status !== "all") filter.status = status;
    const q = qString(req.query.q, "q")?.trim();
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const matchingBuyers = await User.find({ $or: [{ email: rx }, { name: rx }] })
        .select("_id")
        .limit(500);
      const or: Record<string, unknown>[] = [
        { orderNumber: rx },
        { "payment.paymentIntentId": rx },
        { buyer: { $in: matchingBuyers.map((u) => u._id) } },
      ];
      // Admins paste the order id straight from the URL — match _id too.
      if (Types.ObjectId.isValid(q)) or.push({ _id: new Types.ObjectId(q) });
      filter.$or = or;
    }

    const [items, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("buyer", "name email")
        .lean(),
      Order.countDocuments(filter),
    ]);

    res.json({
      success: true,
      orders: items,
      pagination: pageMeta(total, page, limit),
    });
  })
);

/** GET /api/admin/orders/:id */
orderRouter.get(
  "/admin/orders/:id",
  verifyToken,
  verifyAdmin,
  catchAsync(async (req: Request, res: Response) => {
    const order = await Order.findById(req.params.id).populate("buyer", "name email image role").lean();
    if (!order) throw ApiError.notFound("Order not found");
    res.json({ success: true, order });
  })
);
