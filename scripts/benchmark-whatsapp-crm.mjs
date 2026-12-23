// Synthetic benchmark. All model, Meta and database requests are local mocks.
// Usage: node scripts/benchmark-whatsapp-crm.mjs <saas-food-path> <baseline-commit>
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import vm from "node:vm";

const [webPath, baseline] = process.argv.slice(2);
if (!webPath || !baseline) throw new Error("Provide the saas-food path and baseline commit.");
const root = resolve(webPath);
const require = createRequire(root + "/package.json");
const ts = require("typescript");

function versionedCode(file, original) {
  const source = original
    ? execFileSync("git", ["show", baseline + ":" + file], { cwd: root, encoding: "utf8" })
    : readFileSync(resolve(root, file), "utf8");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

function stats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    samples: sorted.length,
    median_ms: +((sorted[14] + sorted[15]) / 2).toFixed(2),
    p95_ms: +sorted[28].toFixed(2),
    max_ms: +sorted[29].toFixed(2),
  };
}

const modelFile = "supabase/functions/_shared/whatsapp-catalog-pilot.ts";
for (const [scenario, question, decision] of [
  ["menu", "quiero ver el menú", { kind: "menu", query: "", promotions: false, reply: "" }],
  ["contextual", "¿y la de pollo?", { kind: "catalog", query: "pollo", promotions: false, reply: "" }],
]) {
  for (const original of [true, false]) {
    const exports = {};
    vm.runInNewContext(versionedCode(modelFile, original), { exports, performance, AbortSignal, Response, fetch });
    const durations = [];
    let requests = 0;
    let errors = 0;
    for (let index = 0; index < 30; index++) {
      const started = performance.now();
      const result = await exports.interpretCatalogQuestion(question, "spark", "synthetic", async () => {
        requests++;
        await delay(100);
        return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(decision) } }] });
      }, { history: [{ role: "assistant", text: "¿Quieres pizza o hamburguesa?" }] });
      durations.push(performance.now() - started);
      if (result?.kind !== decision.kind || result?.query !== decision.query) errors++;
    }
    console.log({ scenario, version: original ? "before" : "after", ...stats(durations), provider_calls: requests, errors });
  }
}

const inboxFile = "src/lib/services/whatsapp-crm.service.ts";
const now = new Date().toISOString();
const conversationId = "11111111-1111-4111-8111-111111111111";
const restaurantId = "22222222-2222-4222-8222-222222222222";
const messages = Array.from({ length: 600 }, (_, index) => ({
  id: "m" + index, message_id: "m" + index, conversation_id: conversationId,
  from_phone: "synthetic", message_type: "text", message_text: "Synthetic",
  received_at: now, whatsapp_timestamp: now,
  payload: { direction: "inbound", referral: { source_id: "synthetic" } },
}));
const rows = {
  whatsapp_conversations: [{
    id: conversationId, restaurant_id: restaurantId, customer_id: "customer",
    from_phone: "synthetic", channel_key: "101", state: "idle", last_customer_message_at: now, updated_at: now,
  }],
  whatsapp_messages: messages,
  whatsapp_customers: [{ id: "customer", phone: "synthetic", display_name: "Synthetic" }],
  restaurant_whatsapp_connections: [{ restaurant_id: restaurantId, status: "connected", phone_number_id: "101", waba_id: "100", display_phone_number: "+59170000001" }],
};

function mockDatabase() {
  let dbCalls = 0;
  let metaCalls = 0;
  const admin = {
    from(table) {
      let single = false;
      let max = Infinity;
      let count = false;
      let head = false;
      const filters = [];
      const value = (row, key) => key.includes("->>") ? row.payload?.[key.split("->>")[1]] : row[key];
      const query = {
        select(_columns, options) {
          count = !!options?.count;
          head = !!options?.head;
          return query;
        },
        eq(key, expected) { filters.push(row => value(row, key) === expected); return query; },
        neq(key, expected) { filters.push(row => value(row, key) !== expected); return query; },
        gte(key, expected) { filters.push(row => value(row, key) >= expected); return query; },
        gt(key, expected) { filters.push(row => value(row, key) > expected); return query; },
        in(key, expected) { filters.push(row => expected.includes(value(row, key))); return query; },
        order() { return query; },
        limit(amount) { max = amount; return query; },
        maybeSingle() { single = true; return query; },
        async then(fulfill) {
          dbCalls++;
          await delay(10);
          const found = (rows[table] ?? []).filter(row => filters.every(filter => filter(row)));
          return fulfill({
            data: head ? null : single ? found[0] ?? null : found.slice(0, max),
            count: count ? found.length : null,
            error: null,
          });
        },
      };
      return query;
    },
    async rpc() {
      dbCalls++;
      await delay(10);
      return { data: [messages[0]], error: null };
    },
  };
  const mocks = {
    "@/lib/supabase/admin": { createAdminClient: () => admin },
    "@/lib/supabase/env": { hasSupabaseEnv: () => true },
    "@/lib/services/whatsapp-connection.service": {
      insideWhatsAppReplyWindow: () => true,
      metaGraphVersion: "v26.0",
      resolveWhatsAppSender: async () => ({ token: "fake" }),
    },
  };
  return {
    mocks,
    counts: () => ({ dbCalls, metaCalls }),
    fetch: async () => {
      metaCalls++;
      await delay(100);
      return Response.json({});
    },
  };
}

for (const original of [true, false]) {
  const code = versionedCode(inboxFile, original);
  const durations = [];
  let db = 0;
  let meta = 0;
  let errors = 0;
  for (let index = 0; index < 30; index++) {
    const fixture = mockDatabase();
    const exports = {};
    vm.runInNewContext(code, {
      exports, require: name => fixture.mocks[name] ?? require(name), process: { env: {} },
      fetch: fixture.fetch, performance, URL, Response, AbortSignal,
      console: { log() {}, warn() {}, error() {} },
    });
    const started = performance.now();
    const inbox = await exports.whatsappCrmService.getWorkspace(
      restaurantId, conversationId, original ? undefined : { includeUsage: false },
    );
    durations.push(performance.now() - started);
    if (inbox.selectedConversation?.id !== conversationId || !inbox.messages.length ||
        inbox.conversations[0].acquisitionSource !== "meta_entry") errors++;
    const counts = fixture.counts();
    db += counts.dbCalls;
    meta += counts.metaCalls;
  }
  console.log({
    scenario: "inbox", version: original ? "before" : "after", ...stats(durations),
    db_calls_per_read: db / 30, meta_calls: meta, errors,
  });
}
