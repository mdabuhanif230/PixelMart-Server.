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

describe("POST /api/ai/recommend", () => {
  it("uses Gemini when available and returns the model used", async () => {
    env.aiApiKey = "";
    env.geminiApiKey = "test-gemini-key";
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: JSON.stringify({ ids: [productId], reason: "Matches fintech dashboards." }) }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app).post("/api/ai/recommend").send({ query: "finance dashboard", limit: 3 });

    expect(res.status).toBe(200);
    expect(res.body.source).toBe("ai");
    expect(res.body.model).toBe(env.geminiModel);
    expect(res.body.products.map((p: { _id: string }) => p._id)).toEqual([productId]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("degrades gracefully to local ranking when no AI key is configured", async () => {
    env.aiApiKey = "";
    env.geminiApiKey = "";

    const res = await request(app).post("/api/ai/recommend").send({ query: "finance dashboard", limit: 3 });

    expect(res.status).toBe(200);
    expect(res.body.source).toBe("local");
    expect(res.body.model).toBeNull();
    expect(res.body.products.map((p: { _id: string }) => p._id)).toEqual([productId]);
  });
});
