#!/usr/bin/env node
/**
 * Read-only production D1 schema/data inventory.
 * Every remote SQL statement is restricted to SELECT or read-only PRAGMA.
 * No migration apply, DDL, DML, or raw application rows are emitted.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = process.cwd();
const SQL_DIR = join(ROOT, "sql");
const OUTPUT_DIR = resolve(ROOT, "../../artifacts/d1-reconciliation");
const EXPECTED_DATABASE_ID = "83f2911c-59e7-42aa-8e60-2c2db361cff1";
const EXPECTED_DATABASE_NAME = "gomogie-db";

function assertReadOnly(sql) {
  const normalized = sql.trim().replace(/^\uFEFF/, "");
  if (!/^(SELECT|PRAGMA)\b/i.test(normalized)) throw new Error("Blocked non-read-only SQL statement.");
  if (/(;[\s\S]*\S)|\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|ATTACH|DETACH|VACUUM)\b/i.test(normalized)) {
    throw new Error("Blocked SQL containing multiple statements or a write/DDL keyword.");
  }
}

function collectRows(value) {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    // Wrangler --json wraps each statement result as { results, success, meta }.
    // Prefer the inner result rows even when there is exactly one row; otherwise
    // a one-element outer wrapper is mistaken for the SQL result itself.
    const wrappedRows = value.flatMap(item =>
      item && typeof item === "object" && Array.isArray(item.results) ? item.results : []
    );
    if (wrappedRows.length || value.some(item => item && typeof item === "object" && Array.isArray(item?.results))) {
      return wrappedRows;
    }
    if (value.every(item => item && typeof item === "object" && !Array.isArray(item))) return value;
    for (const item of value) {
      const rows = collectRows(item);
      if (rows.length) return rows;
    }
    return [];
  }
  if (Array.isArray(value.results)) {
    // Wrangler's top-level object contains a results array of statement wrappers.
    // Unwrap those wrappers before returning SQL rows, including one-row and zero-row results.
    const nestedResults = value.results.filter(
      item => item && typeof item === "object" && Array.isArray(item.results)
    );
    if (nestedResults.length || value.results.some(
      item => item && typeof item === "object" && Array.isArray(item?.results)
    )) {
      return nestedResults.flatMap(item => item.results);
    }
    return value.results;
  }
  for (const child of Object.values(value)) {
    const rows = collectRows(child);
    if (rows.length) return rows;
  }
  return [];
}

function query(sql) {
  assertReadOnly(sql);
  const stdout = execFileSync("wrangler", [
    "d1", "execute", EXPECTED_DATABASE_NAME, "--remote", "--command", sql, "--json"
  ], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 20 * 1024 * 1024 });
  let parsed;
  try { parsed = JSON.parse(stdout); }
  catch { throw new Error("Wrangler returned non-JSON output for a read-only query."); }
  // collectRows already returns the complete SQL row array. Do not sort it
  // and select its first row: callers expect an array (e.g. sqlite_master objects).
  return collectRows(parsed);
}

function quoteIdentifier(value) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}

const config = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
const configuredName = config.match(/database_name\s*=\s*"([^"]+)"/)?.[1];
const configuredId = config.match(/database_id\s*=\s*"([^"]+)"/)?.[1];
if (configuredName !== EXPECTED_DATABASE_NAME || configuredId !== EXPECTED_DATABASE_ID) {
  throw new Error("wrangler.toml D1 binding does not match the audited production database identity.");
}
if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
  throw new Error("Missing Cloudflare read-only credentials.");
}

mkdirSync(OUTPUT_DIR, { recursive: true });
const startedAt = new Date().toISOString();
const objects = query(
  "SELECT type, name, tbl_name, sql FROM sqlite_master " +
  "WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY CASE type WHEN 'table' THEN 1 WHEN 'index' THEN 2 WHEN 'trigger' THEN 3 WHEN 'view' THEN 4 ELSE 5 END, name"
);
const tables = objects.filter(row => row.type === "table").map(row => String(row.name));
const schema = [];

for (const table of tables) {
  const pragmaName = table.replaceAll("'", "''");
  schema.push({
    table,
    columns: query("PRAGMA table_xinfo('" + pragmaName + "')"),
    indexes: query("PRAGMA index_list('" + pragmaName + "')"),
    foreign_keys: query("PRAGMA foreign_key_list('" + pragmaName + "')")
  });
}

const rowCounts = [];
// D1's compound SELECT limit is lower than expected; use one read-only count per table.
for (let index = 0; index < tables.length; index++) {
  const table = tables[index];
  const result = query(
    "SELECT " + index + " AS ordinal, '" + table.replaceAll("'", "''") +
    "' AS table_name, COUNT(*) AS row_count FROM " + quoteIdentifier(table)
  );
  rowCounts.push(...result);
}
const foreignKeyViolations = query("SELECT COUNT(*) AS violation_count FROM pragma_foreign_key_check");
const migrationLedgerExists = tables.includes("d1_migrations");
const migrationLedger = migrationLedgerExists
  ? query("SELECT name, applied_at FROM d1_migrations ORDER BY id")
  : [];

const migrationFiles = readdirSync(SQL_DIR)
  .filter(name => name.endsWith(".sql"))
  .sort()
  .map(name => {
    const source = readFileSync(join(SQL_DIR, name), "utf8");
    return {
      name,
      sha256: createHash("sha256").update(source).digest("hex"),
      bytes: Buffer.byteLength(source),
      create_table: (source.match(/\bCREATE\s+TABLE\b/gi) || []).length,
      alter_table: (source.match(/\bALTER\s+TABLE\b/gi) || []).length,
      create_index: (source.match(/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/gi) || []).length,
      insert: (source.match(/\bINSERT\b/gi) || []).length,
      update: (source.match(/\bUPDATE\b/gi) || []).length,
      delete: (source.match(/\bDELETE\b/gi) || []).length,
      drop: (source.match(/\bDROP\b/gi) || []).length
    };
  });

const report = {
  audit_type: "read-only-production-d1-schema-and-data-reconciliation",
  started_at: startedAt,
  completed_at: new Date().toISOString(),
  production_database: { name: EXPECTED_DATABASE_NAME, id: EXPECTED_DATABASE_ID, wrangler_config_verified: true },
  safety: {
    remote: true,
    allowed_sql_classes: ["SELECT", "read-only PRAGMA"],
    migration_apply_executed: false,
    ddl_executed: false,
    dml_executed: false,
    application_row_values_exported: false
  },
  inventory: {
    object_count: objects.length,
    table_count: tables.length,
    migration_file_count: migrationFiles.length,
    objects,
    tables: schema,
    row_counts: rowCounts,
    foreign_key_violation_count: foreignKeyViolations[0]?.violation_count ?? null,
    migration_ledger: { exists: migrationLedgerExists, rows: migrationLedger },
    migration_files: migrationFiles
  }
};

const outputPath = join(OUTPUT_DIR, "production-d1-reconciliation.json");
writeFileSync(outputPath, JSON.stringify(report, null, 2) + "\n");
const summary = [
  "# GomoGie Production D1 Reconciliation Audit",
  "",
  "- Database: gomogie-db",
  "- Database ID: " + EXPECTED_DATABASE_ID,
  "- Started: " + startedAt,
  "- Tables: " + tables.length,
  "- SQLite objects: " + objects.length,
  "- Source migrations: " + migrationFiles.length,
  "- D1 migration ledger present: " + migrationLedgerExists,
  "- D1 migration ledger rows: " + migrationLedger.length,
  "- Foreign-key violations: " + (foreignKeyViolations[0]?.violation_count ?? "unknown"),
  "",
  "## Read-only guarantees",
  "",
  "- Remote statements are restricted to SELECT and read-only PRAGMA.",
  "- No migration was applied.",
  "- No DDL or DML was executed.",
  "- No application row values were exported; only schema, counts and migration ledger metadata were collected.",
  "",
  "## Table row counts",
  "",
  "| Table | Rows |",
  "|---|---:|",
  ...rowCounts.map(row => "| " + row.table_name + " | " + row.row_count + " |"),
  "",
  "Full schema, indexes, foreign keys, triggers, migration ledger and source migration hashes are in production-d1-reconciliation.json."
].join("\n");
writeFileSync(join(OUTPUT_DIR, "summary.md"), summary + "\n");
console.log(summary);
console.log("\nJSON report: " + outputPath);
