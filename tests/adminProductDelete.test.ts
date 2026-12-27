import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { PRIVATE_DIR, UPLOADS_DIR } from "../src/middleware/upload";
import { Product } from "../src/models/product.model";
import { clearCollections, makeProduct, makeUser } from "./testFixtures";

const app = createApp();
let adminToken = "";
let buyerToken = "";

beforeEach(async () => {
  await clearCollections();
  const admin = await makeUser("admin", "admin@test.dev");
  const buyer = await makeUser("buyer", "buyer@test.dev");
  adminToken = admin.token;
  buyerToken = buyer.token;
});

describe("admin product deletion", () => {
  it("requires authentication", async () => {
    const product = await makeProduct();
    const res = await request(app).delete(`/api/admin/products/${product._id}`);
    expect(res.status).toBe(401);
    expect(await Product.findById(product._id)).not.toBeNull();
  });

  it("forbids non-admin users", async () => {
    const product = await makeProduct();
    const res = await request(app)
      .delete(`/api/admin/products/${product._id}`)
      .set("Authorization", `Bearer ${buyerToken}`);
    expect(res.status).toBe(403);
    expect(await Product.findById(product._id)).not.toBeNull();
  });

  it("lets an admin hard-delete a product and clean up its private/public files", async () => {
    const privateKey = `audit-delete-${Date.now()}.zip`;
    const thumbName = `audit-thumb-${Date.now()}.jpg`;
    const previewName = `audit-preview-${Date.now()}.jpg`;
    const privatePath = path.join(PRIVATE_DIR, privateKey);
    const thumbPath = path.join(UPLOADS_DIR, thumbName);
    const previewPath = path.join(UPLOADS_DIR, previewName);
    for (const p of [privatePath, thumbPath, previewPath]) fs.writeFileSync(p, "test");

    const product = await makeProduct({
      fileKey: privateKey,
      thumbnail: `/uploads/${thumbName}`,
      previews: [`/uploads/${previewName}`],
    });

    const res = await request(app)
      .delete(`/api/admin/products/${product._id}`)
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(await Product.findById(product._id)).toBeNull();

    // Cleanup is async (fs.unlink callback); allow a brief moment for ENOENT.
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const p of [privatePath, thumbPath, previewPath]) {
      expect(fs.existsSync(p)).toBe(false);
    }
  });

  it("returns 404 for an unknown product id", async () => {
    const res = await request(app)
      .delete("/api/admin/products/507f1f77bcf86cd799439011")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});
