import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { User } from "../src/models/user.model";
import { signToken } from "../src/middleware/verifyToken";

const app = createApp();
const email = "persistent-photo@test.dev";
let token = "";
const tinyPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=";

beforeEach(async () => {
  await User.deleteMany({ email });
  const user = await User.create({ name: "Photo Buyer", email, role: "buyer" });
  token = signToken({ sub: String(user._id), email: user.email, role: user.role, name: user.name });
});

describe("persistent profile photo", () => {
  it("stores a base64 image data URL on the user document", async () => {
    const res = await request(app)
      .put("/api/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ image: tinyPng });

    expect(res.status).toBe(200);
    expect(res.body.user.image).toBe(tinyPng);

    const me = await request(app).get("/api/me").set("Authorization", `Bearer ${token}`);
    expect(me.body.user.image).toBe(tinyPng);
  });

  it("keeps supporting hosted URLs and uploaded paths", async () => {
    const hosted = await request(app)
      .put("/api/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ image: "https://example.com/avatar.jpg" });
    expect(hosted.status).toBe(200);
    expect(hosted.body.user.image).toBe("https://example.com/avatar.jpg");

    const local = await request(app)
      .put("/api/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ image: "/uploads/123-avatar.jpg" });
    expect(local.status).toBe(200);
    expect(local.body.user.image).toBe("/uploads/123-avatar.jpg");
  });

  it("rejects non-image or oversized data URLs", async () => {
    const badType = await request(app)
      .put("/api/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ image: "data:text/html;base64,PHNjcmlwdD4=" });
    expect(badType.status).toBe(400);

    const tooLarge = await request(app)
      .put("/api/me")
      .set("Authorization", `Bearer ${token}`)
      .send({ image: `data:image/png;base64,${"A".repeat(1_600_000)}` });
    expect(tooLarge.status).toBe(400);
  });
});
