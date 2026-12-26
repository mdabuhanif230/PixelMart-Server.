import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";

const app = createApp();

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/media/resolve", () => {
  it("resolves an imgbb share page to its og:image direct URL", async () => {
    const direct = "https://i.ibb.co/SD5hXy6H/photo.png";
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "HEAD") {
        return new Response(null, { status: 200, headers: { "Content-Type": "image/png" } });
      }
      expect(url).toBe("https://ibb.co/Q7p2FQJh");
      return new Response(
        `<html><head><meta property="og:image" content="${direct}" /></head></html>`,
        { status: 200, headers: { "Content-Type": "text/html" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app).get("/api/media/resolve").query({ url: "https://ibb.co/Q7p2FQJh" });

    expect(res.status).toBe(200);
    expect(res.body.url).toBe(direct);
  });

  it("does not treat look-alike hosts (ibb.co.evil.com) as imgbb — passes through without fetching", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app)
      .get("/api/media/resolve")
      .query({ url: "https://ibb.co.evil.com/page" });

    expect(res.status).toBe(200);
    expect(res.body.url).toBe("https://ibb.co.evil.com/page");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not treat ibb.co.com as imgbb", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app).get("/api/media/resolve").query({ url: "https://ibb.co.com/Q7p2FQJh" });

    expect(res.status).toBe(200);
    expect(res.body.url).toBe("https://ibb.co.com/Q7p2FQJh");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("passes non-imgbb URLs through unchanged", async () => {
    const res = await request(app).get("/api/media/resolve").query({ url: "https://example.com/avatar.jpg" });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe("https://example.com/avatar.jpg");
  });

  it("rejects invalid URLs", async () => {
    const res = await request(app).get("/api/media/resolve").query({ url: "javascript:alert(1)" });
    expect(res.status).toBe(400);
  });
});
