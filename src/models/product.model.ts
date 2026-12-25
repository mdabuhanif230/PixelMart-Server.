import { Schema, model, Types } from "mongoose";

export type ProductStatus = "pending" | "approved" | "rejected" | "archived";

export interface IProduct {
  _id: Types.ObjectId;
  name: string;
  seller: Types.ObjectId;
  category: Types.ObjectId;
  shortDescription: string;
  description: string;
  thumbnail: string;
  previews: string[];
  /** Private storage key — file is never served statically, only via download endpoint */
  fileKey: string;
  fileName: string;
  price: number;
  discountPrice?: number;
  tags: string[];
  fileType: string;
  fileSize: string;
  status: ProductStatus;
  rejectionReason?: string;
  totalSales: number;
  /** denormalized on every review write so filter/sort by rating stays a plain indexed query */
  ratingAvg: number;
  ratingCount: number;
  /** cached denormalized seller name for fast search/sort */
  sellerName: string;
  categoryName: string;
  createdAt: Date;
  updatedAt: Date;
}

