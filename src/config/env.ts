import dotenv from "dotenv";

dotenv.config();

function required(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (value === undefined || value === "") {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

/** Values that must never ship — the dev fallback and the .env.example placeholder. */
const KNOWN_WEAK_SECRETS = new Set([
  "dev-secret-pixelmart-change-me-in-production",
  "change-me-to-a-long-random-string",
]);

/**
 * The secret signs Better Auth cookies AND the API JWT. Anything short or
 * publicly known lets anyone forge tokens for arbitrary users, so refuse to
 * boot instead of silently continuing.
 */
function requiredSecret(key: string): string {
  const value = required(key);
  if (value.length < 32 || KNOWN_WEAK_SECRETS.has(value)) {
    throw new Error(
      `${key} is missing, shorter than 32 characters, or a known placeholder. ` +
        `Generate a real secret: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
    );
  }
  return value;
}

/** Numeric env var with sanity bounds — `Number("abc")` would otherwise be NaN. */
function intEnv(key: string, fallback: number): number {
  const n = Number(process.env[key]);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: intEnv("PORT", 5000),
  clientOrigins: (process.env.CLIENT_ORIGINS ?? process.env.CLIENT_URL ?? "http://localhost:3000")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),

  mongodbUri: required("MONGODB_URI"),

  betterAuthSecret: requiredSecret("BETTER_AUTH_SECRET"),
  betterAuthUrl: process.env.BETTER_AUTH_URL ?? "http://localhost:5000",

  // The JWT is HMAC-signed with the Better Auth secret so the Next.js
  // /api/token route and this Express API always agree on the key material.
  jwtSecret: requiredSecret("BETTER_AUTH_SECRET"),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? "7d",

  stripeSecretKey: process.env.STRIPE_SECRET_KEY ?? "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY ?? "",
  stripeCurrency: process.env.STRIPE_CURRENCY ?? "usd",

  aiApiKey: process.env.AI_API_KEY ?? "",
  aiBaseUrl: process.env.AI_BASE_URL ?? "https://api.openai.com/v1",
  aiModel: process.env.AI_MODEL ?? "gpt-4o-mini",

  // Customer-facing chatbot — Google Gemini (key never leaves the server).
  geminiApiKey: process.env.GEMINI_API_KEY ?? "",
  geminiBaseUrl: process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta",
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",

  maxFileSizeMb: intEnv("MAX_FILE_SIZE_MB", 20),
};
