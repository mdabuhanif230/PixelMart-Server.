import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

const app = createApp();

/**
 * Regression tests for bugs found in the audit: client mistakes must be
 * 400s, never 500s — and query-string type confusion must not reach
 * Mongo filters.
 */
describe("error handling (no client error may surface as 500)", () => {
  it("malformed JSON body → 400, not 500", async () => {
    const res = await request(app)
      .post("/api/orders")
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("invalid ObjectId in a public route param → 400, not 500", async () => {
    const res = await request(app).get("/api/reviews/product/not-an-id");
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("array query param (?q[]=a) → 400, not a TypeError 500", async () => {
    const res = await request(app).get("/api/products").query({ "q[]": "a" });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('"q"');
  });

  it("repeated query param (?q=x&q=y) → 400, not a TypeError 500", async () => {
    const res = await request(app).get("/api/products?q=x&q=y");
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('"q"');
  });

  it("object query param (?category[a]=b) → 400, not a TypeError 500", async () => {
    const res = await request(app).get("/api/products?category[a]=b");
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('"category"');
  });

  it("unbalanced regex in search (?q=((() is treated literally — 200, not a RegExp throw", async () => {
    const res = await request(app).get("/api/products").query({ q: "(((" });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it("unknown route → 404 with the standard envelope", async () => {
    const res = await request(app).get("/api/definitely-not-a-route");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: "API route not found" });
  });
});
