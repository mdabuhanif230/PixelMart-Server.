import { Router } from "express";
import { productUpload } from "../../middleware/upload";
import { attachOptionalUser, verifyToken } from "../../middleware/verifyToken";
import { requireAuth, verifyAdmin, verifySeller } from "../../middleware/roles";
import {
  adminDeleteProduct,
  adminGetProduct,
  adminGetProducts,
  adminModerateProduct,
  archiveMyProduct,
  createProduct,
  deleteMyProduct,
  getBestSelling,
  getFeatured,
  getMyProductById,
  getMyProducts,
  getProductById,
  getProducts,
  getRecent,
  getTrending,
  updateMyProduct,
} from "./product.controller";

export const productRouter = Router();

/* public */
productRouter.get("/products", attachOptionalUser, getProducts);
productRouter.get("/products/featured", getFeatured);
productRouter.get("/products/trending", getTrending);
productRouter.get("/products/recent", getRecent);
productRouter.get("/products/best-selling", getBestSelling);
productRouter.get("/products/:id", attachOptionalUser, getProductById);

/* seller — ownership enforced inside the controller (seller === req.user)
   Both `/products/seller/products` (documented contract, used by the client)
   and `/seller/products` (legacy alias) are registered. */
const SELLER_PRODUCT_PATHS = ["/products/seller/products", "/seller/products"];
productRouter.post(SELLER_PRODUCT_PATHS, verifyToken, verifySeller, productUpload, createProduct);
productRouter.get(SELLER_PRODUCT_PATHS, verifyToken, verifySeller, getMyProducts);
productRouter.get([...SELLER_PRODUCT_PATHS.map((p) => `${p}/:id`)], verifyToken, verifySeller, getMyProductById);
productRouter.put([...SELLER_PRODUCT_PATHS.map((p) => `${p}/:id`)], verifyToken, verifySeller, productUpload, updateMyProduct);
productRouter.delete([...SELLER_PRODUCT_PATHS.map((p) => `${p}/:id`)], verifyToken, verifySeller, deleteMyProduct);
productRouter.patch(
  [...SELLER_PRODUCT_PATHS.map((p) => `${p}/:id/archive`)],
  verifyToken,
  verifySeller,
  archiveMyProduct
);

/* admin moderation */
productRouter.get("/admin/products", verifyToken, verifyAdmin, adminGetProducts);
productRouter.get("/admin/products/:id", verifyToken, verifyAdmin, adminGetProduct);
productRouter.patch("/admin/products/:id/status", verifyToken, verifyAdmin, adminModerateProduct);
productRouter.delete("/admin/products/:id", verifyToken, verifyAdmin, adminDeleteProduct);
