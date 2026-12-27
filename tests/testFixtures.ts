import { Types } from "mongoose";
import { signToken } from "../src/middleware/verifyToken";
import { User } from "../src/models/user.model";
import { Category } from "../src/models/category.model";
import { Product } from "../src/models/product.model";
import { Order } from "../src/models/order.model";
import { Review } from "../src/models/review.model";
import { SellerApplication } from "../src/models/sellerApplication.model";

export async function clearCollections() {
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Product.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
    SellerApplication.deleteMany({}),
  ]);
}

export async function makeUser(role: "admin" | "seller" | "buyer", email: string, name = role) {
  const user = await User.create({ name, email, role, isBlocked: false });
  const token = signToken({ sub: String(user._id), email: user.email, role: user.role, name: user.name });
  return { user, token };
}

export async function makeCategory() {
  const suffix = new Types.ObjectId().toString().slice(-6);
  return Category.create({
    name: `UI Kits ${suffix}`,
    slug: `ui-kits-${suffix}`,
    description: "Interface kits",
    isActive: true,
  });
}

export async function makeProduct(
  overrides: Partial<{
    name: string;
    seller: Types.ObjectId;
    category: Types.ObjectId;
    price: number;
    discountPrice: number | null;
    status: "pending" | "approved" | "rejected" | "archived";
    fileKey: string;
    thumbnail: string;
    previews: string[];
    description: string;
  }> = {}
) {
  const category = overrides.category ?? (await makeCategory())._id;
  const seller = overrides.seller ?? new Types.ObjectId();
  return Product.create({
    name: overrides.name ?? "Sample Digital Product",
    seller,
    category,
    categoryName: "UI Kits",
    shortDescription: "A short description for testing",
    description: overrides.description ?? "A full description long enough to pass validation",
    thumbnail: overrides.thumbnail ?? "/uploads/thumb.jpg",
    previews: overrides.previews ?? ["/uploads/preview.jpg"],
    fileKey: overrides.fileKey ?? "private-test.zip",
    fileName: "sample.zip",
    price: overrides.price ?? 50,
    discountPrice: overrides.discountPrice ?? null,
    tags: ["test"],
    fileType: "ZIP",
    fileSize: "1.00 MB",
    sellerName: "Seller",
    status: overrides.status ?? "approved",
  });
}
