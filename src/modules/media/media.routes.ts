import { Router } from "express";
import { z } from "zod";
import { catchAsync } from "../../utils/catchAsync";
import { ApiError } from "../../utils/ApiError";

export const mediaRouter = Router();

const schema = z.object({ url: z.string().url().max(600) });

/** Resolve an imgbb share page (ibb.co / ibb.co.com) to its direct image URL. */
mediaRouter.get(
  "/resolve",
  catchAsync(async (req, res) => {
    const { url } = schema.parse(req.query);
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw ApiError.badRequest("Invalid image URL.");
    }
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw ApiError.badRequest("Invalid image URL.");
    }

    const isImgbbHost = /^(?:i\.)?ibb\.co(?:\.com)?$/i.test(parsed.hostname);
    if (!isImgbbHost) return res.json({ success: true, url });

    let directUrl = parsed.toString();
    if (!/^i\.ibb\.co/i.test(parsed.hostname)) {
      const page = await fetch(parsed.toString(), {
        signal: AbortSignal.timeout(10_000),
        headers: { "User-Agent": "Mozilla/5.0" },
      });
      if (!page.ok) {
        throw ApiError.badRequest("Could not open that imgbb page — paste the Direct Link instead.");
      }
      const html = await page.text();
      const og =
        html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ??
        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
      const candidate = og?.[1] ?? html.match(/https?:\/\/i\.ibb\.co(?:\.com)?\/[^"'\s<>]+/i)?.[0];
      if (!candidate) {
        throw ApiError.badRequest("No direct image link found on that imgbb page.");
      }
      const resolved = new URL(candidate);
      if (!/^i\.ibb\.co/i.test(resolved.hostname)) {
        throw ApiError.badRequest("Unexpected image host.");
      }
      directUrl = resolved.toString();
    }

    const head = await fetch(directUrl, { method: "HEAD", signal: AbortSignal.timeout(8_000) });
    if (!head.ok || !head.headers.get("content-type")?.startsWith("image/")) {
      throw ApiError.badRequest("That image link is not reachable.");
    }
    res.json({ success: true, url: directUrl });
  })
);
