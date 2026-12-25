import { Router, Request, Response } from "express";
import { z } from "zod";
import { User } from "../../models/user.model";
import { Product } from "../../models/product.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";

export const userRouter = Router();

const DATA_IMAGE = /^data:image\/(?:jpeg|png|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE_LENGTH = 1_500_000;

const profileSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters").max(80).optional(),
  image: z
    .string()
    .max(MAX_IMAGE_LENGTH, "Profile photo is too large.")
    .refine(
      (value) =>
        !value ||
        value.startsWith("/uploads/") ||
        /^https?:\/\//i.test(value) ||
        DATA_IMAGE.test(value),
      "Unsupported profile photo format."
    )
    .optional(),
  bio: z.string().max(500).optional(),
  phone: z.string().max(30).optional(),
});

/** GET /api/me — profile of the authenticated user (role & status are read-only) */
userRouter.get(
  "/me",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const user = await User.findById(req.user!._id)
      .select("name email image role isBlocked bio phone wishlist createdAt")
      .lean();
    res.json({ success: true, user });
  })
);

/** PUT /api/me — buyers/sellers update permitted fields only; role & block status never editable */
userRouter.put(
  "/me",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const body = profileSchema.parse(req.body);
    // `role` and `isBlocked` are intentionally absent from the schema → mass-assignment safe
    const user = await User.findByIdAndUpdate(req.user!._id, body, {
      new: true,
      runValidators: true,
    }).select("name email image role isBlocked bio phone wishlist createdAt");

    if (!user) throw ApiError.notFound("User not found");
    res.json({ success: true, message: "Profile updated.", user });
  })
);

/* ------------------------------------------------------------------ */
/* Wishlist (embedded in the user document — no extra collection)      */
/* ------------------------------------------------------------------ */

