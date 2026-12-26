import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { ApiError } from "../utils/ApiError";
import { env } from "../config/env";

export const notFoundHandler = (_req: Request, res: Response) => {
  res.status(404).json({ success: false, message: "API route not found" });
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const errorHandler = (
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) => {
  if (error instanceof ApiError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }

  if (error instanceof ZodError) {
    const message = error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(" | ");
    return res.status(400).json({ success: false, message });
  }

  // Mongoose duplicate key
  if ((error as { code?: number })?.code === 11000) {
    return res.status(409).json({ success: false, message: "Duplicate value for a unique field." });
  }

  if ((error as { name?: string })?.name === "CastError") {
    return res.status(400).json({ success: false, message: "Invalid identifier format." });
  }

  // Invalid ObjectId from `new Types.ObjectId(userInput)` (BSONError is the
  // parent of CastError — mongoose casts use CastError, direct BSON calls
  // throw BSONError; both are client errors, not 500s).
  if ((error as { name?: string })?.name === "BSONError") {
    return res.status(400).json({ success: false, message: "Invalid identifier format." });
  }

  // Malformed JSON request body (body-parser sets type=entity.parse.failed)
  if ((error as { type?: string })?.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "Malformed JSON in request body." });
  }

  // Mongoose document validation (enum/min/max violations on create/save)
  if ((error as { name?: string })?.name === "ValidationError") {
    const message = Object.values((error as { errors: Record<string, { message: string }> }).errors ?? {})
      .map((e) => e.message)
      .join(" | ");
    return res.status(400).json({ success: false, message: message || "Validation failed." });
  }

  // Multer upload errors (file too large, unexpected field, …)
  if ((error as { name?: string })?.name === "MulterError") {
    const code = (error as { code?: string }).code;
    const status = code === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message =
      code === "LIMIT_FILE_SIZE" ? "File exceeds the maximum allowed size." : "Invalid file upload.";
    return res.status(status).json({ success: false, message });
  }

  console.error("[api] Unhandled error:", error);
  res.status(500).json({
    success: false,
    message: env.nodeEnv === "production" ? "Internal server error" : String((error as Error)?.message ?? error),
  });
};
