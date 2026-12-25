/**
 * PixelMart development seed.
 *   npm run seed          → wipes domain collections and rebuilds demo data
 *
 * Users are created through Better Auth (same config as the client) so
 * passwords are hashed exactly the way the app expects.
 */
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { connectDB, disconnectDB } from "../config/db";
import { env } from "../config/env";
import { User } from "../models/user.model";
import { Category } from "../models/category.model";
import { Product } from "../models/product.model";
import { Order } from "../models/order.model";
import { Review } from "../models/review.model";
import { SellerApplication } from "../models/sellerApplication.model";
import { recomputeProductRating } from "../modules/product/product.service";
import { PLATFORM_COMMISSION_RATE } from "../services/order.service";

const PRIVATE_DIR = path.join(process.cwd(), "private");

const img = (seed: string, w = 800, h = 600) => `https://picsum.photos/seed/${seed}/${w}/${h}`;

const daysAgo = (d: number) => new Date(Date.now() - d * 864e5);

type AuthInstance = {
  api: {
    signUpEmail: (opts: { body: { name: string; email: string; password: string } }) => Promise<unknown>;
  };
};

async function ensureUser(
  auth: AuthInstance,
  profile: { name: string; email: string; password: string; image: string }
) {
  try {
    await auth.api.signUpEmail({
      body: { name: profile.name, email: profile.email, password: profile.password },
    });
  } catch {
    /* already exists */
  }
  const user = await User.findOne({ email: profile.email });
  if (!user) throw new Error(`Failed to create ${profile.email}`);
  return user;
}

async function main() {
  console.log("[seed] connecting…");
  await connectDB();

  const db = mongoose.connection.db!;
  const auth = betterAuth({
    baseURL: env.betterAuthUrl,
    secret: env.betterAuthSecret,
    database: mongodbAdapter(db),
    session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24 },
    emailAndPassword: { enabled: true },
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "buyer", required: false, input: false },
        isBlocked: { type: "boolean", defaultValue: false, required: false, input: false },
        bio: { type: "string", defaultValue: "", required: false },
        phone: { type: "string", defaultValue: "", required: false },
      },
    },
  });

  /* ---------- wipe ---------- */
  console.log("[seed] clearing collections…");
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Product.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
    SellerApplication.deleteMany({}),
    mongoose.connection.collection("session").deleteMany({}),
    mongoose.connection.collection("account").deleteMany({}),
  ]);

  /* ---------- users ---------- */
  console.log("[seed] creating users (Better Auth)…");
  const admin = await ensureUser(auth, {
    name: "Ayaan Rahman",
    email: "mhabuhanif230@gmail.com",
    password: "Hanif15387126",
    image: img("pixelmart-admin", 200, 200),
  });
  const seller1 = await ensureUser(auth, {
    name: "Nusrat Jahan",
    email: "nusrat@pixelmart.com",
    password: "Seller@1234",
    image: img("pixelmart-seller1", 200, 200),
  });
  const seller2 = await ensureUser(auth, {
    name: "Tanvir Ahmed",
    email: "tanvir@pixelmart.com",
    password: "Seller@1234",
    image: img("pixelmart-seller2", 200, 200),
  });
  const seller3 = await ensureUser(auth, {
    name: "Sadia Islam",
    email: "sadia@pixelmart.com",
    password: "Seller@1234",
    image: img("pixelmart-seller3", 200, 200),
  });
  const buyer1 = await ensureUser(auth, {
    name: "Rafiul Karim",
    email: "rafi@pixelmart.com",
    password: "Buyer@1234",
    image: img("pixelmart-buyer1", 200, 200),
  });
  const buyer2 = await ensureUser(auth, {
    name: "Mehjabin Chowdhury",
    email: "meh@pixelmart.com",
    password: "Buyer@1234",
    image: img("pixelmart-buyer2", 200, 200),
  });
  const buyer3 = await ensureUser(auth, {
    name: "Imran Hossain",
    email: "imran@pixelmart.com",
    password: "Buyer@1234",
    image: img("pixelmart-buyer3", 200, 200),
  });
  const pendingBuyer = await ensureUser(auth, {
    name: "Farhana Akter",
    email: "farhana@pixelmart.com",
    password: "Buyer@1234",
    image: img("pixelmart-buyer4", 200, 200),
  });

  admin.role = "admin";
  admin.bio = "Platform administrator at PixelMart.";
  await admin.save();
  for (const s of [seller1, seller2, seller3]) {
    s.role = "seller";
    await s.save();
  }
  buyer1.bio = "Frontend developer who ships fast.";
  buyer1.phone = "+8801711000111";
  await buyer1.save();

  /* ---------- categories ---------- */
  console.log("[seed] categories…");
  const categoryDefs = [
    { name: "Website Templates", slug: "website-templates", icon: "layout" },
    { name: "UI Kits", slug: "ui-kits", icon: "component" },
    { name: "Source Code", slug: "source-code", icon: "code" },
    { name: "Graphics & Illustrations", slug: "graphics", icon: "palette" },
    { name: "E-books", slug: "ebooks", icon: "book" },
    { name: "Presentation Templates", slug: "presentations", icon: "presentation" },
    { name: "Icons & Vectors", slug: "icons", icon: "sparkles" },
    { name: "Fonts", slug: "fonts", icon: "type" },
  ];
  const categories = await Category.insertMany(
    categoryDefs.map((c) => ({ ...c, description: `${c.name} for digital creators` }))
  );
  const cat = (slug: string) => categories.find((c) => c.slug === slug)!;

  /* ---------- private demo files ---------- */
  if (!fs.existsSync(PRIVATE_DIR)) fs.mkdirSync(PRIVATE_DIR, { recursive: true });
  const demoFile = (slug: string, label: string) => {
    const key = `demo-${slug}.txt`;
    fs.writeFileSync(
      path.join(PRIVATE_DIR, key),
      `PixelMart demo package — ${label}\n\nThis is a placeholder file used by the seeded demo product.\nReal sellers upload real ZIP packages through the dashboard.\n`
    );
    return key;
  };

  /* ---------- products ---------- */
  console.log("[seed] products…");
  type P = {
    name: string;
    cat: string;
    seller: typeof seller1;
    price: number;
    discount?: number;
    tags: string[];
    fileType: string;
    short: string;
    desc: string;
    status?: "pending" | "rejected" | "approved";
    sales: number;
    days: number;
  };

  const defs: P[] = [
    {
      name: "Nebula SaaS Landing Page Template",
      cat: "website-templates",
      seller: seller1,
      price: 49,
      discount: 34,
      tags: ["landing", "saas", "nextjs", "responsive"],
      fileType: "ZIP",
      short: "Conversion-focused SaaS landing page built with Next.js and Tailwind.",
      desc: "Nebula is a production-ready SaaS landing page template with 12 sections, dark mode, blog layout and a fully responsive grid. Ships with clean, documented code so you can rebrand it in under an hour.",
      sales: 148,
      days: 120,
    },
    {
      name: "Aurora Dashboard UI Kit (Figma)",
      cat: "ui-kits",
      seller: seller1,
      price: 39,
      discount: 27,
      tags: ["dashboard", "figma", "ui-kit", "charts"],
      fileType: "FIG",
      short: "120+ dashboard screens, auto-layout components and design tokens.",
      desc: "Aurora is a complete dashboard design system: light & dark themes, data tables, charts, settings flows and 120 pixel-perfect screens. Variables and components are named for handoff to developers.",
      sales: 96,
      days: 96,
    },
    {
      name: "PixelMart Boilerplate — Next.js + Stripe",
      cat: "source-code",
      seller: seller2,
      price: 79,
      discount: 59,
      tags: ["nextjs", "stripe", "boilerplate", "typescript"],
      fileType: "ZIP",
      short: "Full-stack starter with auth, payments and a modular Express API.",
      desc: "Ship your next marketplace in days. Includes Better Auth integration, Stripe checkout, role-based dashboards, MongoDB models and a modular Express backend with JWT middleware.",
      sales: 212,
      days: 150,
    },
    {
      name: "Retro Wave Illustration Pack",
      cat: "graphics",
      seller: seller3,
      price: 24,
      tags: ["illustration", "retro", "vectors", "bundle"],
      fileType: "PNG",
      short: "45 hand-drawn retro illustrations in PNG and SVG.",
      desc: "A curated pack of 45 synthwave-inspired illustrations — suns, grids, skylines and characters — exported as crisp PNGs and editable SVGs.",
      sales: 64,
      days: 60,
    },
    {
      name: "The Freelance Designer Playbook",
      cat: "ebooks",
      seller: seller2,
      price: 19,
      discount: 12,
      tags: ["ebook", "freelance", "career", "pdf"],
      fileType: "PDF",
      short: "120-page guide to pricing, pitching and retaining design clients.",
      desc: "Learn the business side of design: positioning, proposals, pricing psychology, contracts and client retention — with templates you can copy today.",
      sales: 331,
      days: 200,
    },
    {
      name: "Investor Pitch Deck System",
      cat: "presentations",
      seller: seller1,
      price: 29,
      tags: ["pitch", "keynote", "powerpoint", "startup"],
      fileType: "PPTX",
      short: "60-slide investor deck with charts, mockups and speaker notes.",
      desc: "A story-driven pitch deck used by two seed-funded startups. Includes editable charts, product mockups, financial slides and guidance notes for every slide.",
      sales: 87,
      days: 45,
    },
    {
      name: "Lineal — 320 Pixel-Perfect Icons",
      cat: "icons",
      seller: seller3,
      price: 15,
      tags: ["icons", "svg", "line", "ui"],
      fileType: "SVG",
      short: "320 consistent 24px line icons with multiple stroke weights.",
      desc: "A systematic icon family drawn on a 24px grid with 1.5 and 2px strokes. Delivered as individual SVGs plus a Figma library.",
      sales: 410,
      days: 110,
    },
    {
      name: "Grotesk Display Font Family",
      cat: "fonts",
      seller: seller2,
      price: 35,
      discount: 25,
      tags: ["font", "typography", "display", "variable"],
      fileType: "OTF",
      short: "Variable display font with 6 weights and extended language support.",
      desc: "A confident grotesk for headlines: 6 weights, variable axis, 400+ glyphs with Latin Extended and Cyrillic coverage. Web fonts included (woff2).",
      sales: 58,
      days: 75,
    },
    {
      name: "E-commerce Admin Dashboard Template",
      cat: "website-templates",
      seller: seller2,
      price: 55,
      tags: ["admin", "ecommerce", "react", "dashboard"],
      fileType: "ZIP",
      short: "Admin template with products, orders, customers and analytics views.",
