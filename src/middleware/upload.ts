import multer from "multer";
import path from "path";
import fs from "fs";
import { Request } from "express";
import { env } from "../config/env";
import { ApiError } from "../utils/ApiError";

export const UPLOADS_DIR = path.join(process.cwd(), "uploads");
export const PRIVATE_DIR = path.join(process.cwd(), "private");

for (const dir of [UPLOADS_DIR, PRIVATE_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

/**
 * Public images only — SVG is deliberately excluded: an SVG is an HTML
 * document, and one with an embedded <script> served from the API origin
 * is stored XSS. `image/svg+xml` used to be accepted here.
 */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
/** Storage extension implied by each accepted image MIME type. */
const SAFE_IMAGE_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const FILE_TYPES = [
  "application/zip",
  "application/x-zip-compressed",
  "application/pdf",
  "application/json",
  "text/plain",
  "application/x-rar-compressed",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream",
];

/**
 * The stored name's extension comes from the VALIDATED mime type for images
 * (never from the client-supplied filename): a file named `evil.html` sent
 * as `image/png` is stored as `.png` and served as `image/png` — inert.
 * Non-image files (private product files) keep their original extension.
 */
const safeStoredName = (file: Express.Multer.File): string => {
  const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_") || "file";
  const originalExt = path.extname(safeName);
  const ext = SAFE_IMAGE_EXT[file.mimetype] ?? originalExt.toLowerCase();
  const base = originalExt ? safeName.slice(0, -originalExt.length) : safeName;
  return `${Date.now()}-${Math.round(Math.random() * 1e9)}-${base}${ext}`;
};

const diskStorage = (destination: string): multer.StorageEngine =>
  multer.diskStorage({
    destination,
    filename: (_req, file, cb) => cb(null, safeStoredName(file)),
  });

const imageUpload = multer({
  storage: diskStorage(UPLOADS_DIR),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!IMAGE_TYPES.includes(file.mimetype)) {
      return cb(ApiError.badRequest("Only image files (jpg, png, webp, gif) are allowed."));
    }
    cb(null, true);
  },
});

const productFileUpload = multer({
  storage: diskStorage(PRIVATE_DIR),
  limits: { fileSize: env.maxFileSizeMb * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedExt = [".zip", ".rar", ".pdf", ".json", ".txt", ".fig", ".sketch", ".psd", ".xlsx", ".docx", ".pptx", ".html", ".css", ".js"];
    if (!FILE_TYPES.includes(file.mimetype) && !allowedExt.includes(ext)) {
      return cb(ApiError.badRequest(`File type not allowed. Allowed: ${allowedExt.join(", ")}`));
    }
    cb(null, true);
  },
});

/** POST /api/upload/image — public image (thumbnail, preview, profile photo) */
export const uploadImage = imageUpload.single("image");

/**
 * Create a multer instance bound to the product-file private folder.
 * Used by POST /api/seller/products — file never becomes publicly reachable.
 */
export const uploadProductFile = productFileUpload.single("file");

/** Upload several preview images at once */
export const uploadImages = imageUpload.array("images", 8);

/**
 * Single request for POST /api/seller/products:
 *  - `file`      → PRIVATE_DIR (digital product, only reachable through the download endpoint)
 *  - `thumbnail` / `previews` → UPLOADS_DIR (public images)
 */
export const productUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, file, cb) =>
      cb(null, file.fieldname === "file" ? PRIVATE_DIR : UPLOADS_DIR),
    filename: (_req, file, cb) => cb(null, safeStoredName(file)),
  }),
  limits: { fileSize: env.maxFileSizeMb * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === "file") {
      const ext = path.extname(file.originalname).toLowerCase();
      const allowedExt = [".zip", ".rar", ".pdf", ".json", ".txt", ".fig", ".sketch", ".psd", ".xlsx", ".docx", ".pptx", ".html"];
      if (!FILE_TYPES.includes(file.mimetype) && !allowedExt.includes(ext)) {
        return cb(ApiError.badRequest(`Product file type not allowed. Allowed: ${allowedExt.join(", ")}`));
      }
      return cb(null, true);
    }
    if (!IMAGE_TYPES.includes(file.mimetype)) {
      return cb(ApiError.badRequest("Only image files are allowed for thumbnail/previews."));
    }
    cb(null, true);
  },
}).fields([
  { name: "file", maxCount: 1 },
  { name: "thumbnail", maxCount: 1 },
  { name: "previews", maxCount: 8 },
]);

export function cleanupUpload(file?: Express.Multer.File) {
  if (!file) return;
  fs.unlink(file.path, () => undefined);
}

export function cleanupUploads(files?: Express.Multer.File[]) {
  (files ?? []).forEach(cleanupUpload);
}
