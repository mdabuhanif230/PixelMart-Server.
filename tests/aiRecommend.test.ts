import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Types } from "mongoose";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { Product } from "../src/models/product.model";
import { User } from "../src/models/user.model";

const app = createApp();
let productId = "";

beforeEach(async () => {
  await Promise.all([Product.deleteMany({}), User.deleteMany({})]);
  const seller = await User.create({ name: "Seller", email: "ai-seller@test.dev", role: "seller" });
  const product = await Product.create({
    name: "Minimal Finance Dashboard",
    seller: seller._id,
    category: new Types.ObjectId(),
    categoryName: "UI Kits",
    tags: ["finance", "dashboard"],
    shortDescription: "Clean fintech dashboard UI",
    description: "Clean fintech dashboard UI",
    thumbnail: "https://example.test/dashboard.png",
    fileKey: "dashboard.zip",
    fileName: "dashboard.zip",
    fileType: "ZIP",
    price: 29,
    status: "approved",
  });
  productId = String(product._id);
});

afterEach(() => {
  vi.unstubAllGlobals();
  env.aiApiKey = "";
  env.geminiApiKey = "";
});

