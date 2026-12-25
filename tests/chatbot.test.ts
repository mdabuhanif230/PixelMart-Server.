import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";

const app = createApp();

afterEach(() => {
  vi.unstubAllGlobals();
  env.geminiApiKey = ""; // setup.ts starts every run in fallback mode
});

describe("POST /api/chatbot/chat", () => {
  it("returns a graceful fallback reply when no Gemini key is configured", async () => {
    const res = await request(app)
      .post("/api/chatbot/chat")
      .send({ message: "How do I download my purchases?", history: [] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe("fallback");
    expect(res.body.model).toBeNull();
    expect(res.body.reply.toLowerCase()).toContain("my purchases");
  });

  it("greets a first-time user even in fallback mode", async () => {
    const res = await request(app).post("/api/chatbot/chat").send({ message: "hello" });
    expect(res.status).toBe(200);
    expect(res.body.reply).toMatch(/hello|assistant/i);
  });

  it("validates the message payload", async () => {
    const res = await request(app).post("/api/chatbot/chat").send({ message: "" });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("reports configuration status", async () => {
    const res = await request(app).get("/api/chatbot/status");
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false);
    expect(res.body.model).toBeNull();
  });

