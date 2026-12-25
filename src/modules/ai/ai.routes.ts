import { Router, Request, Response } from "express";
import { z } from "zod";
import { Product } from "../../models/product.model";
import { Order } from "../../models/order.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { env } from "../../config/env";
import { attachOptionalUser } from "../../middleware/verifyToken";

export const aiRouter = Router();

const schema = z.object({
  query: z.string().min(2, "Tell us what you are looking for.").max(400),
  limit: z.coerce.number().int().min(1).max(8).optional().default(6),
});

const forYouSchema = z.object({
  limit: z.coerce.number().int().min(1).max(8).optional().default(4),
});

interface CatalogEntry {
  id: string;
  name: string;
  category: string;
  seller: string;
  price: number;
  discountPrice: number | null;
  tags: string[];
  fileType: string;
  rating: number;
  sales: number;
  shortDescription: string;
}

async function loadCatalog(): Promise<CatalogEntry[]> {
  const products = await Product.find({ status: "approved" })
    .sort({ totalSales: -1, createdAt: -1 })
    .limit(80)
    .select("name categoryName sellerName price discountPrice tags fileType ratingAvg totalSales shortDescription")
    .lean();

  return products.map((p) => ({
    id: String(p._id),
    name: p.name,
    category: p.categoryName,
    seller: p.sellerName,
    price: p.price,
    discountPrice: p.discountPrice ?? null,
    tags: p.tags ?? [],
    fileType: p.fileType,
    rating: p.ratingAvg ?? 0,
    sales: p.totalSales ?? 0,
    shortDescription: (p.shortDescription ?? "").slice(0, 160),
  }));
}

/** Deterministic relevance scoring — also the graceful fallback when the AI API is unavailable. */
function localScore(catalog: CatalogEntry[], query: string, limit: number) {
  const tokens = query.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
  const scored = catalog.map((item) => {
    const haystack = `${item.name} ${item.category} ${item.seller} ${item.tags.join(" ")} ${item.fileType} ${item.shortDescription}`.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (item.name.toLowerCase().includes(token)) score += 5;
      if (item.category.toLowerCase().includes(token)) score += 3;
      if (item.tags.some((t) => t.toLowerCase().includes(token))) score += 3;
      if (haystack.includes(token)) score += 1;
    }
    score += item.rating * 0.5 + Math.min(item.sales, 50) * 0.05;
    return { item, score };
  });

  const matches = scored.filter((s) => s.score > 1).sort((a, b) => b.score - a.score);
  return (matches.length ? matches : scored.sort((a, b) => b.score - a.score)).slice(0, limit).map((s) => s.item.id);
}

async function askAI(catalog: CatalogEntry[], query: string, limit: number) {
  if (!env.aiApiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(`${env.aiBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.aiApiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: env.aiModel,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are the product recommendation engine of PixelMart, a digital product marketplace. " +
              "Given the buyer query and the catalog JSON, pick the best matching products. " +
              'Reply ONLY with JSON: {"ids": ["<id>", ...], "reason": "<one short sentence>"}. ' +
              `Return at most ${limit} ids, ordered best-first. Only use ids present in the catalog.`,
          },
          {
            role: "user",
            content: `QUERY: ${query}\n\nCATALOG:\n${JSON.stringify(catalog)}`,
          },
        ],
      }),
    });

    if (!response.ok) throw new Error(`AI API responded with ${response.status}`);
    const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = data.choices?.[0]?.message?.content ?? "";

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("AI returned an unparseable response");
    const parsed = JSON.parse(jsonMatch[0]) as { ids?: unknown; reason?: unknown };

    const validIds = Array.isArray(parsed.ids)
      ? (parsed.ids as unknown[]).map(String).filter((id) => catalog.some((c) => c.id === id)).slice(0, limit)
      : [];

    return {
      ids: validIds,
      reason: typeof parsed.reason === "string" ? parsed.reason : "Matched to your query.",
    };
  } catch (error) {
    console.warn("[ai] OpenAI-compatible request failed:", (error as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type AiSelection = { ids: string[]; reason: string; model: string };

/** Gemini fallback for recommendations — the same provider that powers the chatbot. */
async function askGemini(catalog: CatalogEntry[], query: string, limit: number): Promise<AiSelection | null> {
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
        systemInstruction: {
          parts: [
            {
              text:
                "You are the product recommendation engine of PixelMart, a digital product marketplace. " +
                "Given the buyer query and the catalog JSON, pick the best matching products. " +
                'Reply ONLY with JSON: {"ids": ["<id>", ...], "reason": "<one short sentence>"}. ' +
                `Return at most ${limit} ids, ordered best-first. Only use ids present in the catalog.`,
            },
          ],
        },
        contents: [{ role: "user", parts: [{ text: `QUERY: ${query}\n\nCATALOG:\n${JSON.stringify(catalog)}` }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 600 },
      }),
    });

    if (!response.ok) throw new Error(`Gemini responded with ${response.status}`);
    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = (data.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? "").join("");
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("Gemini returned an unparseable response");
    const parsed = JSON.parse(jsonMatch[0]) as { ids?: unknown; reason?: unknown };

    const validIds = Array.isArray(parsed.ids)
      ? (parsed.ids as unknown[]).map(String).filter((id) => catalog.some((c) => c.id === id)).slice(0, limit)
      : [];
    if (!validIds.length) return null;

    return {
      ids: validIds,
      reason: typeof parsed.reason === "string" ? parsed.reason : "Matched to your query.",
      model: env.geminiModel,
    };
  } catch (error) {
    console.warn("[ai] Gemini request failed:", (error as Error).message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST /api/ai/recommend — AI-powered product recommendations.
 * Keys stay on the server; tries the configured AI provider, then Gemini,
 * and finally degrades to a deterministic relevance engine.
 */
aiRouter.post(
  "/recommend",
  attachOptionalUser,
  catchAsync(async (req: Request, res: Response) => {
    const { query, limit } = schema.parse(req.body);
    const catalog = await loadCatalog();

    if (!catalog.length) {
      throw ApiError.notFound("No products are available yet.");
    }

    const primary = await askAI(catalog, query, limit);
    const aiResult = primary?.ids?.length
      ? { ids: primary.ids, reason: primary.reason, model: env.aiModel }
      : await askGemini(catalog, query, limit);
    const ids = aiResult?.ids?.length ? aiResult.ids : localScore(catalog, query, limit);

