import "dotenv/config";

// Point every module at the test database / Redis before anything imports the db client.
Object.assign(process.env, { NODE_ENV: "test" });
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:63799/1";
process.env.APP_SECRET = "integration-secret-integration-secret-0123";
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.APP_URL = "https://app.outreach-tests.io";
process.env.ENABLE_TEST_SENDING = "true";
process.env.OUTBOX_DIR = "./.outbox-test";
