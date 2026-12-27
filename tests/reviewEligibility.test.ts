import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Types } from "mongoose";
import { createApp } from "../src/app";
import { Order } from "../src/models/order.model";
import { Product } from "../src/models/product.model";
import { Review } from "../src/models/review.model";
import { recomputeProductRating } from "../src/modules/product/product.service";
import { clearCollections, makeProduct, makeUser } from "./testFixtures";

const app = createApp();
let adminToken = "";
let sellerToken = "";
let buyerToken = "";
let otherBuyerToken = "";
let sellerId: Types.ObjectId;
let buyerId: Types.ObjectId;

beforeEach(async () => {
  await clearCollections();
  const admin = await makeUser("admin", "admin@test.dev");
  const seller = await makeUser("seller", "seller@test.dev");
  const buyer = await makeUser("buyer", "buyer@test.dev");
  const otherBuyer = await makeUser("buyer", "other-buyer@test.dev");
  adminToken = admin.token;
  sellerToken = seller.token;
  buyerToken = buyer.token;
  otherBuyerToken = otherBuyer.token;
  sellerId = seller.user._id;
  buyerId = buyer.user._id;
});

const paidOrderFor = (buyer: Types.ObjectId, product: Awaited<ReturnType<typeof makeProduct>>) =>
  Order.create({
    buyer,
    orderNumber: `PM-${new Types.ObjectId().toString().slice(-8)}`,
    status: "paid",
    subtotal: product.price,
    total: product.price,
    currency: "usd",
    items: [
      {
        product: product._id,
        seller: product.seller,
        title: product.name,
        price: product.price,
        discountPrice: product.discountPrice ?? null,
        quantity: 1,
        gross: product.price,
        commission: product.price * 0.1,
        net: product.price * 0.9,
      },
    ],
    payment: { gateway: "stripe", status: "paid", paidAt: new Date() },
  });

describe("review moderation & eligibility", () => {
  it("does not let an admin bypass the moderation reason via DELETE /api/reviews/:id", async () => {
    const product = await makeProduct({ seller: sellerId });
    const review = await Review.create({
      product: product._id,
      reviewer: buyerId,
      rating: 4,
      comment: "A genuine buyer review",
      reviewerName: "Buyer",
      productName: product.name,
    });
    await recomputeProductRating(product._id);

    const res = await request(app)
      .delete(`/api/reviews/${review._id}`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(404);
    expect(await Review.findById(review._id)).not.toBeNull();

    const reload = await Product.findById(product._id);
    expect(reload?.ratingAvg).toBe(4);
    expect(reload?.ratingCount).toBe(1);
  });

  it("requires a moderation reason on DELETE /api/reviews/admin/:id and recomputes the rating", async () => {
    const product = await makeProduct({ seller: sellerId });
    const review = await Review.create({
      product: product._id,
      reviewer: buyerId,
      rating: 5,
      comment: "Off-topic comment to remove",
      reviewerName: "Buyer",
      productName: product.name,
    });
    await recomputeProductRating(product._id);

    const noReason = await request(app)
      .delete(`/api/reviews/admin/${review._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(noReason.status).toBe(400);

    const moderated = await request(app)
      .delete(`/api/reviews/admin/${review._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Violates community guidelines" });
    expect(moderated.status).toBe(200);

    const updatedReview = await Review.findById(review._id);
    expect(updatedReview?.isRemoved).toBe(true);
    expect(updatedReview?.removalReason).toBe("Violates community guidelines");
    const updatedProduct = await Product.findById(product._id);
    expect(updatedProduct?.ratingAvg).toBe(0);
    expect(updatedProduct?.ratingCount).toBe(0);
  });

  it("still lets the author delete their own review and recomputes the rating", async () => {
    const product = await makeProduct({ seller: sellerId });
    const review = await Review.create({
      product: product._id,
      reviewer: buyerId,
      rating: 5,
      comment: "Loved this kit",
      reviewerName: "Buyer",
      productName: product.name,
    });
    await recomputeProductRating(product._id);

    const res = await request(app)
      .delete(`/api/reviews/${review._id}`)
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(res.status).toBe(200);
    expect(await Review.findById(review._id)).toBeNull();
    const updatedProduct = await Product.findById(product._id);
    expect(updatedProduct?.ratingCount).toBe(0);
    expect(updatedProduct?.ratingAvg).toBe(0);
  });

  it("computes viewerCanReview from actual purchase/eligibility rules", async () => {
    const product = await makeProduct({ seller: sellerId });

    const guest = await request(app).get(`/api/reviews/product/${product._id}?page=2&limit=3`);
    expect(guest.status).toBe(200);
    expect(guest.body.viewerCanReview).toBe(false);
    expect(guest.body.pagination).toMatchObject({
      page: 2,
      limit: 3,
      currentPage: 2,
      pageSize: 3,
      total: 0,
      totalPages: 1,
    });

    // Buyer without a paid order cannot review.
    const unpurchased = await request(app)
      .get(`/api/reviews/product/${product._id}`)
      .set("Authorization", `Bearer ${otherBuyerToken}`);
    expect(unpurchased.body.viewerCanReview).toBe(false);

    // Seller cannot review their own product even with an order.
    await paidOrderFor(sellerId, product);
    const sellerView = await request(app)
      .get(`/api/reviews/product/${product._id}`)
      .set("Authorization", `Bearer ${sellerToken}`);
    expect(sellerView.body.viewerCanReview).toBe(false);

    // Verified purchaser can review.
    await paidOrderFor(buyerId, product);
    const eligible = await request(app)
      .get(`/api/reviews/product/${product._id}`)
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(eligible.body.viewerCanReview).toBe(true);

    // Once reviewed, viewerCanReview becomes false.
    await Review.create({
      product: product._id,
      reviewer: buyerId,
      rating: 5,
      comment: "Already reviewed this product",
      reviewerName: "Buyer",
      productName: product.name,
    });
    const reviewed = await request(app)
      .get(`/api/reviews/product/${product._id}`)
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(reviewed.body.viewerCanReview).toBe(false);
  });
});
