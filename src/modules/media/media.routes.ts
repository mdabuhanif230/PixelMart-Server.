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

