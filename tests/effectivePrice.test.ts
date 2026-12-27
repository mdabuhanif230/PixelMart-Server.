import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import mongoose, { Types } from "mongoose";
import { createApp } from "../src/app";
import { backfillEffectivePrice } from "../src/config/db";
import { Order } from "../src/models/order.model";
import { Product } from "../src/models/product.model";
import { clearCollections, makeCategory, makeProduct, makeUser } from "./testFixtures";

const app = createApp();
let adminToken = "";
let buyerToken = "";
let sellerToken = "";

beforeEach(async () => {
  await clearCollections();
  adminToken = (await makeUser("admin", "admin@test.dev")).token;
  buyerToken = (await makeUser("buyer", "buyer@test.dev")).token;
  sellerToken = (await makeUser("seller", "seller@test.dev")).token;
});

describe("effectivePrice filtering & sorting", () => {
  it("keeps effectivePrice synced on save and insertMany", async () => {
    const category = await makeCategory();
    const seller = new Types.ObjectId();
    const created = await Product.create({
      name: "Saved With Discount",
      seller,
      category: category._id,
      categoryName: category.name,
      shortDescription: "Short description here",
      description: "Full description here for the product",
      thumbnail: "/uploads/a.jpg",
      fileKey: "a.zip",
      price: 99,
      discountPrice: 40,
      fileType: "ZIP",
    });
    expect(created.effectivePrice).toBe(40);
    created.discountPrice = undefined;
    await created.save();
    expect(created.effectivePrice).toBe(99);

    const [bulk] = await Product.insertMany([
      {
        name: "Inserted With Discount",
        seller,
        category: category._id,
        categoryName: category.name,
        shortDescription: "Short description here",
        description: "Full description here for the product",
        thumbnail: "/uploads/b.jpg",
        fileKey: "b.zip",
        price: 80,
        discountPrice: 25,
        status: "approved",
        fileType: "ZIP",
      },
    ]);
    expect(bulk.effectivePrice).toBe(25);
  });

  it("sorts and filters by the discounted effective price", async () => {
    // Base price order: A(50) < B(60, discount 10) < C(70, discount 35)
    // Effective price order: B(10) < C(35) < A(50)
    await makeProduct({ name: "Alpha Full Price", price: 50, discountPrice: null });
    await makeProduct({ name: "Beta Small Discount", price: 60, discountPrice: 10 });
    await makeProduct({ name: "Gamma Big Discount", price: 70, discountPrice: 35 });

    const asc = await request(app).get("/api/products?sort=price_asc");
    expect(asc.status).toBe(200);
    expect(asc.body.products.map((p: { name: string }) => p.name)).toEqual([
      "Beta Small Discount",
      "Gamma Big Discount",
      "Alpha Full Price",
    ]);
    expect(asc.body.pagination).toMatchObject({
      page: 1,
      limit: 12,
      currentPage: 1,
      pageSize: 12,
      total: 3,
      totalPages: 1,
    });

    const desc = await request(app).get("/api/products?sort=price_desc");
    expect(desc.body.products.map((p: { name: string }) => p.name)).toEqual([
      "Alpha Full Price",
      "Gamma Big Discount",
      "Beta Small Discount",
    ]);

    const ranged = await request(app).get("/api/products?minPrice=15&maxPrice=40");
    expect(ranged.body.products.map((p: { name: string }) => p.name)).toEqual(["Gamma Big Discount"]);
  });

  it("backfills legacy documents missing effectivePrice using $ifNull", async () => {
    const category = await makeCategory();
    const seller = new Types.ObjectId();
    await mongoose.connection.collection("products").insertMany([
      {
        name: "Legacy Discounted",
        seller,
        category: category._id,
        shortDescription: "Short description here",
        description: "Full description here for the product",
        thumbnail: "/uploads/legacy.jpg",
        fileKey: "legacy.zip",
        price: 80,
        discountPrice: 20,
        status: "approved",
        fileType: "ZIP",
      },
      {
        name: "Legacy Regular",
        seller,
        category: category._id,
        shortDescription: "Short description here",
        description: "Full description here for the product",
        thumbnail: "/uploads/legacy2.jpg",
        fileKey: "legacy2.zip",
        price: 45,
        discountPrice: null,
        status: "approved",
        fileType: "ZIP",
      },
    ]);

    await backfillEffectivePrice();
    const docs = await Product.find({}).sort({ effectivePrice: 1 }).lean();
    expect(docs.map((d) => d.effectivePrice)).toEqual([20, 45]);

    const filtered = await request(app).get("/api/products?maxPrice=30");
    expect(filtered.body.products).toHaveLength(1);
    expect(filtered.body.products[0].name).toBe("Legacy Discounted");
  });
});

describe("admin order search, stats and pagination aliases", () => {
  it("finds an order by its MongoDB _id and counts all statuses in admin totalOrders", async () => {
    const product = await makeProduct({ price: 40 });
    const buyer = await (await import("../src/models/user.model")).User.findOne({ email: "buyer@test.dev" });
    const order = await Order.create({
      buyer: buyer!._id,
      orderNumber: "PM-AUDIT-0001",
      status: "pending",
      subtotal: 40,
      total: 40,
      currency: "usd",
      items: [
        {
          product: product._id,
          seller: product.seller,
          title: product.name,
          price: 40,
          discountPrice: null,
          quantity: 1,
          gross: 40,
          commission: 4,
          net: 36,
        },
      ],
    });

    const search = await request(app)
      .get(`/api/orders/admin/orders?q=${order._id}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(search.status).toBe(200);
    expect(search.body.orders).toHaveLength(1);
    expect(String(search.body.orders[0]._id)).toBe(String(order._id));
    expect(search.body.pagination).toMatchObject({ currentPage: 1, pageSize: 15 });

    const stats = await request(app)
      .get("/api/stats/admin")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(stats.status).toBe(200);
    expect(stats.body.stats.totalOrders).toBe(1); // pending order included
    expect(stats.body.stats.grossRevenue).toBe(0); // paid orders only

    order.status = "paid";
    await order.save();
    const statsAfterPay = await request(app)
      .get("/api/stats/admin")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(statsAfterPay.body.stats.totalOrders).toBe(1);
    expect(statsAfterPay.body.stats.grossRevenue).toBe(40);
  });

  it("returns both currentPage/pageSize and page/limit on admin lists", async () => {
    const users = await request(app).get("/api/admin/users").set("Authorization", `Bearer ${adminToken}`);
    const products = await request(app).get("/api/admin/products").set("Authorization", `Bearer ${adminToken}`);
    const orders = await request(app).get("/api/orders").set("Authorization", `Bearer ${buyerToken}`);
    const payments = await request(app).get("/api/payments/admin/payments").set("Authorization", `Bearer ${adminToken}`);
    const sales = await request(app).get("/api/sellers/sales").set("Authorization", `Bearer ${sellerToken}`);

    for (const res of [users, products, orders, payments, sales]) {
      expect(res.status).toBe(200);
      expect(res.body.pagination.currentPage).toBe(res.body.pagination.page);
      expect(res.body.pagination.pageSize).toBe(res.body.pagination.limit);
    }
  });
});
