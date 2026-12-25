import { Schema, model, Types } from "mongoose";

export type UserRole = "admin" | "seller" | "buyer";
export type NotificationType = "info" | "success" | "warning" | "order" | "application" | "product";

export interface IUserNotification {
  _id: Types.ObjectId;
  title: string;
  message: string;
  type: NotificationType;
  href: string;
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IUser {
  _id: Types.ObjectId;
  /** Better Auth field */
  name: string;
  /** Better Auth field */
  email: string;
  /** Better Auth field */
  image?: string;
  /** Better Auth field */
  emailVerified: boolean;
  /** Better Auth additional field — server-assigned only, never from client input */
  role: UserRole;
  /** Better Auth additional field — set by admins only */
  isBlocked: boolean;
  bio?: string;
  phone?: string;
  /** Embedded wishlist (optional feature) — product ids, no extra collection */
  wishlist: Types.ObjectId[];
  /** Embedded notifications avoid creating a separate marketplace collection. */
  notifications: IUserNotification[];
  createdAt: Date;
  updatedAt: Date;
}

