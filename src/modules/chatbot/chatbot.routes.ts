import { Router, Request, Response } from "express";
import { z } from "zod";
import { Product } from "../../models/product.model";
import { env } from "../../config/env";
import { catchAsync } from "../../utils/catchAsync";

export const chatbotRouter = Router();

/**
 * Customer-facing AI chatbot for PixelMart.
 * The Gemini key stays on the server; the browser only ever talks to this
 * Express route. Failures degrade to a friendly canned reply so the widget
 * never throws at the user.
 */

const chatSchema = z.object({
  message: z.string().trim().min(1, "Please type a message.").max(2000, "Message is too long."),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(20)
    .optional()
    .default([]),
});

interface CatalogEntry {
  id: string;
  name: string;
  category: string;
  price: number;
  discountPrice: number | null;
  rating: number;
  sales: number;
  tags: string[];
  fileType: string;
  description: string;
}

/** A compact slice of the live catalogue so answers are grounded in real products. */
async function loadCatalog(): Promise<CatalogEntry[]> {
  try {
    const products = await Product.find({ status: "approved" })
      .sort({ totalSales: -1, createdAt: -1 })
      .limit(24)
      .select("name categoryName price discountPrice tags fileType ratingAvg totalSales shortDescription")
      .lean();

    return products.map((p) => ({
      id: String(p._id),
      name: p.name,
      category: p.categoryName,
      price: p.price,
      discountPrice: p.discountPrice ?? null,
      rating: p.ratingAvg ?? 0,
      sales: p.totalSales ?? 0,
      tags: p.tags ?? [],
      fileType: p.fileType,
      description: (p.shortDescription ?? "").slice(0, 140),
    }));
  } catch (error) {
    console.warn("[chatbot] Could not load product catalog:", (error as Error).message);
    return [];
  }
}

function systemPrompt(catalog: CatalogEntry[]): string {
  return (
    "You are 'Pixel Assistant', the friendly support and shopping assistant for PixelMart, " +
    "a marketplace where creators sell digital products (website templates, UI kits, source code, " +
    "graphics, e-books, presentation templates, icons and fonts).\n\n" +
    "Rules:\n" +
    "- Be warm, concise and helpful. Use short paragraphs and simple '- ' bullet lists. No markdown headings.\n" +
    "- Answer general questions normally. For product or shopping questions, use ONLY the LIVE CATALOG below.\n" +
    "- Recommend real products by their exact name and price from the catalog. When you mention one, include its link: /products/<id>\n" +
    "- Never invent products, prices, discounts or links. If nothing matches, suggest browsing /explore.\n" +
    "- Buying flow: browse Explore, open a product, checkout with Stripe (test card 4242 4242 4242 4242), then download from My Purchases.\n" +
    "- Sellers can apply via Become a Seller; approved sellers add products in their dashboard.\n" +
    "- Keep replies under ~150 words unless the user asks for detail. Reply in the same language as the user.\n\n" +
    `LIVE CATALOG (${catalog.length} products):\n${JSON.stringify(catalog)}`
  );
}

type GeminiContent = { role: "user" | "model"; parts: Array<{ text: string }> };

/** Normalize chat history into Gemini's alternating user/model turns. */
function buildContents(
  history: Array<{ role: "user" | "assistant"; content: string }>,
  message: string
): GeminiContent[] {
  const turns: GeminiContent[] = [
    ...history.slice(-12).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as "user" | "model",
      parts: [{ text: m.content.slice(0, 4000) }],
    })),
    { role: "user" as const, parts: [{ text: message }] },
  ];

  const merged: GeminiContent[] = [];
  for (const turn of turns) {
    const previous = merged[merged.length - 1];
    if (previous && previous.role === turn.role) previous.parts.push(...turn.parts);
    else merged.push({ role: turn.role, parts: [...turn.parts] });
  }
  while (merged.length && merged[0].role !== "user") merged.shift();
  return merged.slice(-12);
}

async function askGemini(
  catalog: CatalogEntry[],
  message: string,
  history: Array<{ role: "user" | "assistant"; content: string }>
): Promise<string | null> {
  if (!env.geminiApiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const url = `${env.geminiBaseUrl.replace(/\/$/, "")}/models/${encodeURIComponent(
      env.geminiModel
    )}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt(catalog) }] },
        contents: buildContents(history, message),
        generationConfig: { temperature: 0.7, topP: 0.9, maxOutputTokens: 700 },
      }),
    });

