Object.assign(process.env, { NODE_ENV: "test" });
process.env.DATABASE_URL ??= "postgres://unused/unused";
process.env.APP_SECRET = "unit-test-secret-unit-test-secret-0123456789";
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.APP_URL = "https://app.outreach-tests.io";
