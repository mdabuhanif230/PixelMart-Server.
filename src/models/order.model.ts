import { Schema, model, Types } from "mongoose";

export type OrderStatus = "pending" | "paid" | "failed" | "cancelled";
export type PaymentStatus = "unpaid" | "paid" | "failed" | "refunded";

export interface IOrderItem {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  seller: Types.ObjectId;
  title: string;
  thumbnail: string;
  price: number;
  discountPrice: number;
  quantity: number;
  /** gross = effective price * qty, commission = 10%, net = 90% */
  gross: number;
  commission: number;
  net: number;
}

export interface IOrder {
  _id: Types.ObjectId;
  buyer: Types.ObjectId;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  couponCode?: string;
  total: number;
  currency: string;
  status: OrderStatus;
  payment: {
    gateway: "stripe";
    paymentIntentId?: string;
    transactionId?: string;
    status: PaymentStatus;
    paidAt?: Date;
    cardBrand?: string;
    last4?: string;
  };
  orderNumber: string;
  createdAt: Date;
  updatedAt: Date;
}

const orderItemSchema = new Schema<IOrderItem>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    seller: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true },
    thumbnail: { type: String, default: "" },
    price: { type: Number, required: true, min: 0 },
    discountPrice: { type: Number, min: 0, default: null },
    quantity: { type: Number, default: 1, min: 1 },
    gross: { type: Number, required: true, min: 0 },
    commission: { type: Number, required: true, min: 0 },
    net: { type: Number, required: true, min: 0 },
  },
  { timestamps: false }
);

