import { beforeEach, describe, expect, it } from "vitest";
import mongoose from "mongoose";
import { Product } from "../src/models/product.model";
import { User } from "../src/models/user.model";
import { Category } from "../src/models/category.model";
import { Order } from "../src/models/order.model";
import { createCheckoutSession, markOrderPaid, PLATFORM_COMMISSION_RATE } from "../src/services/order.service";

let sellerId = "";
let buyerId = "";
let productId = "";

beforeEach(async () => {
  await Promise.all([
    Order.deleteMany({}),
    Product.deleteMany({}),
    User.deleteMany({}),
    Category.deleteMany({}),
  ]);

  const seller = await User.create({ name: "Seller", email: "seller@test.dev", role: "seller" });
  const buyer = await User.create({ name: "Buyer", email: "buyer@test.dev", role: "buyer" });
  const category = await Category.create({ name: "UI Kits", slug: "ui-kits" });
  const product = await Product.create({
    name: "Test UI Kit",
    seller: seller._id,
    category: category._id,
    categoryName: category.name,
    shortDescription: "A test kit",
    description: "A test kit with full description",
    thumbnail: "https://example.test/thumb.png",
    fileKey: "demo-test.txt",
    fileName: "test.zip",
    fileType: "ZIP",
    price: 100,
    discountPrice: 80,
    status: "approved",
    sellerName: seller.name,
  });

  sellerId = String(seller._id);
  buyerId = String(buyer._id);
  productId = String(product._id);
});

describe("checkout & commission math", () => {
  it("frozen prices come from the DB, not client input", async () => {
    const { order } = await createCheckoutSession(buyerId, [{ productId, quantity: 2 }]);
    expect(order.items[0]).toMatchObject({ price: 100, discountPrice: 80, quantity: 2, gross: 160 });
    expect(order.total).toBe(160);
    expect(order.subtotal).toBe(200);
    expect(order.discount).toBe(40);
  });

  it("splits 10% platform / 90% seller", async () => {
    const { order } = await createCheckoutSession(buyerId, [{ productId, quantity: 1 }]);
    const item = order.items[0];
    expect(PLATFORM_COMMISSION_RATE).toBe(0.1);
    expect(item.commission).toBe(8);
    expect(item.net).toBe(72);
  });

