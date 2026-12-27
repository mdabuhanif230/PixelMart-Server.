import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Types } from "mongoose";
import { createApp } from "../src/app";
import { PRIVATE_DIR, UPLOADS_DIR } from "../src/middleware/upload";
import { Order } from "../src/models/order.model";
import { Product } from "../src/models/product.model";
import { User } from "../src/models/user.model";
import { clearCollections, makeCategory, makeProduct, makeUser } from "./testFixtures";

const app = createApp();
let adminToken = "";
let sellerToken = "";
let buyerToken = "";
let sellerId: Types.ObjectId;
let buyerId: Types.ObjectId;

const removeTestFiles = (product: { fileKey?: string; thumbnail?: string; previews?: string[] }) => {
  const candidates = [
    product.fileKey ? path.join(PRIVATE_DIR, path.basename(product.fileKey)) : "",
    ...(product.thumbnail?.startsWith("/uploads/")
      ? [path.join(UPLOADS_DIR, path.basename(product.thumbnail))]
      : []),
    ...(product.previews ?? [])
      .filter((p) => p.startsWith("/uploads/"))
      .map((p) => path.join(UPLOADS_DIR, path.basename(p))),
  ].filter(Boolean);
  for (const file of candidates) fs.rmSync(file, { force: true });
};

beforeEach(async () => {
  await clearCollections();
  adminToken = (await makeUser("admin", "admin@test.dev")).token;
  const seller = await makeUser("seller", "seller@test.dev");
  const buyer = await makeUser("buyer", "buyer@test.dev");
  sellerToken = seller.token;
  buyerToken = buyer.token;
  sellerId = seller.user._id;
  buyerId = buyer.user._id;
});

describe("seller archive endpoint", () => {
  it("requires auth and the seller role", async () => {
    const product = await makeProduct({ seller: sellerId });
    expect((await request(app).patch(`/api/products/seller/products/${product._id}/archive`)).status).toBe(401);
    expect(
      (
        await request(app)
          .patch(`/api/products/seller/products/${product._id}/archive`)
          .set("Authorization", `Bearer ${buyerToken}`)
      ).status
    ).toBe(403);
  });

  it("archives only the seller's own product via both paths", async () => {
    const own = await makeProduct({ seller: sellerId, status: "approved" });
    const other = await makeProduct({ status: "approved" });

    for (const url of [
      `/api/products/seller/products/${own._id}/archive`,
      `/api/seller/products/${own._id}/archive`,
    ]) {
      const res = await request(app)
        .patch(url)
        .set("Authorization", `Bearer ${sellerToken}`);
      expect(res.status).toBe(200);
      expect(res.body.product.status).toBe("archived");
    }

    expect((await Product.findById(own._id))?.status).toBe("archived");

    const forbidden = await request(app)
      .patch(`/api/products/seller/products/${other._id}/archive`)
      .set("Authorization", `Bearer ${sellerToken}`);
    expect(forbidden.status).toBe(404);
    expect((await Product.findById(other._id))?.status).toBe("approved");
  });
});

describe("accurate upload metadata & image size cap", () => {
  it("derives fileType and fileSize from the uploaded file, ignoring client strings", async () => {
    const category = await makeCategory();
    const fileBytes = Buffer.from("PK\x03\x04" + "x".repeat(2046));
    const res = await request(app)
      .post("/api/products/seller/products")
      .set("Authorization", `Bearer ${sellerToken}`)
      .field("name", "Uploaded Asset Kit")
      .field("category", String(category._id))
      .field("shortDescription", "Short description for the uploaded asset")
      .field("description", "Full description for the uploaded asset, long enough for validation")
      .field("price", "29")
      .field("tags", "zip,asset")
      .field("fileType", "TOTALLY-FAKE")
      .field("fileSize", "999 GB")
      .attach("file", fileBytes, { filename: "asset-package.zip", contentType: "application/zip" })
      .attach("thumbnail", Buffer.from("png-data"), { filename: "cover.png", contentType: "image/png" })
      .attach("previews", Buffer.from("jpeg-data"), { filename: "shot.jpg", contentType: "image/jpeg" });

    expect(res.status).toBe(201);
    expect(res.body.product.fileType).toBe("ZIP");
    expect(res.body.product.fileSize).toMatch(/KB$/);
    expect(res.body.product.fileSize).not.toContain("999");
    removeTestFiles(await Product.findById(res.body.product._id));
  });

  it("rejects thumbnail/preview images above 5 MB", async () => {
    const category = await makeCategory();
    const res = await request(app)
      .post("/api/products/seller/products")
      .set("Authorization", `Bearer ${sellerToken}`)
      .field("name", "Oversized Image Kit")
      .field("category", String(category._id))
      .field("shortDescription", "Short description for the uploaded asset")
      .field("description", "Full description for the uploaded asset, long enough for validation")
      .field("price", "29")
      .field("tags", "image")
      .attach("file", Buffer.from("small-zip"), { filename: "kit.zip", contentType: "application/zip" })
      .attach("thumbnail", Buffer.alloc(5 * 1024 * 1024 + 1, 1), {
        filename: "huge.png",
        contentType: "image/png",
      });

    expect(res.status).toBe(413);
    expect(res.body.message).toMatch(/5 MB/i);
  });

  it("still allows a private product file larger than 5 MB (up to MAX_FILE_SIZE_MB)", async () => {
    const category = await makeCategory();
    const res = await request(app)
      .post("/api/products/seller/products")
      .set("Authorization", `Bearer ${sellerToken}`)
      .field("name", "Large Private Package")
      .field("category", String(category._id))
      .field("shortDescription", "Short description for the uploaded asset")
      .field("description", "Full description for the uploaded asset, long enough for validation")
      .field("price", "29")
      .field("tags", "zip,large")
      .attach("file", Buffer.alloc(6 * 1024 * 1024, 7), { filename: "big-package.zip", contentType: "application/zip" })
      .attach("thumbnail", Buffer.from("png-data"), { filename: "cover.png", contentType: "image/png" });

    expect(res.status).toBe(201);
    expect(res.body.product.fileType).toBe("ZIP");
    removeTestFiles(await Product.findById(res.body.product._id));
  });
});

describe("meaningful product-update notifications", () => {
  const notificationsForBuyer = async () => (await User.findById(buyerId))?.notifications ?? [];

  it("notifies verified buyers only on substantive re-approval, not first approval or description-only edits", async () => {
    const product = await makeProduct({
      seller: sellerId,
      status: "pending",
      name: "Notified Kit",
      price: 50,
      fileKey: "audit-notify-v1.zip",
      thumbnail: "/uploads/notify-v1.jpg",
    });
    await Order.create({
      buyer: buyerId,
      orderNumber: "PM-NOTIFY-0001",
      status: "paid",
      subtotal: 50,
      total: 50,
      currency: "usd",
      items: [
        {
          product: product._id,
          seller: sellerId,
          title: product.name,
          price: 50,
          discountPrice: null,
          quantity: 1,
          gross: 50,
          commission: 5,
          net: 45,
        },
      ],
      payment: { gateway: "stripe", status: "paid", paidAt: new Date() },
    });

    // First approval: no notification.
    const first = await request(app)
      .patch(`/api/admin/products/${product._id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "approved" });
    expect(first.status).toBe(200);
    expect(await notificationsForBuyer()).toHaveLength(0);

    // Description-only edit while approved: no moderation notification.
    const descEdit = await request(app)
      .put(`/api/products/seller/products/${product._id}`)
      .set("Authorization", `Bearer ${sellerToken}`)
      .send({ description: "A revised full description that changes only the text content." });
    expect(descEdit.status).toBe(200);
    expect(descEdit.body.product.status).toBe("approved");
    const noDescApproval = await request(app)
      .patch(`/api/admin/products/${product._id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "approved" });
    expect(noDescApproval.status).toBe(200);
    expect(await notificationsForBuyer()).toHaveLength(0);

    // Substantive change (price) → returns to pending → re-approval notifies buyer.
    const priceEdit = await request(app)
      .put(`/api/products/seller/products/${product._id}`)
      .set("Authorization", `Bearer ${sellerToken}`)
      .send({ price: 65 });
    expect(priceEdit.status).toBe(200);
    expect(priceEdit.body.product.status).toBe("pending");
    expect(priceEdit.body.product.effectivePrice).toBe(65);

    const reapprove = await request(app)
      .patch(`/api/admin/products/${product._id}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "approved" });
    expect(reapprove.status).toBe(200);
    const notifications = await notificationsForBuyer();
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe("Product update available");
    expect(notifications[0].type).toBe("product");
  });
});
