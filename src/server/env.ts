import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_SECRET: z.string().min(32, "APP_SECRET must be at least 32 characters"),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "ENCRYPTION_KEY must be 32 bytes, base64-encoded"),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  LINKEDIN_CLIENT_ID: z.string().trim().default(""),
  LINKEDIN_CLIENT_SECRET: z.string().trim().default(""),
  /** Outbound proxy (http(s)://user:pass@host:port) for calls to LinkedIn's own API, so they leave from the same
   * IP as the browser the session cookie came from. Supplied and operated by whoever runs this deployment. */
  LINKEDIN_PROXY_URL: z.string().trim().default(""),
  ENABLE_TEST_SENDING: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  OUTBOX_DIR: z.string().default("./.outbox"),
  /** Sending account pre-selected on every new campaign, by its email address. */
  DEFAULT_SENDING_ACCOUNT: z.string().trim().toLowerCase().optional().default(""),
  DISPATCH_INTERVAL_MS: z.coerce.number().int().min(1000).default(10_000),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  /** Deployment-level kill switch for unattended LinkedIn sending (see `linkedin-auto.ts`). A campaign's own
   * "Turn on auto-sending" flag is not enough by itself — this must also be explicitly "true" on whichever
   * host runs the worker, so enabling it always takes two deliberate opt-ins, not one. */
  LINKEDIN_AUTO_ENABLED: z.string().optional().transform((v) => v === "true"),
  LINKEDIN_AUTO_INTERVAL_MS: z.coerce.number().int().min(30_000).default(90_000),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Validated environment. Throws a readable error listing every missing/invalid variable. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}\nSee .env.example and README.md.`);
  }
  cached = parsed.data;
  return cached;
}

export function googleConfigured(): boolean {
  const e = env();
  return Boolean(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
}
