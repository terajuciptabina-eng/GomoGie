#!/usr/bin/env node
/**
 * Aggregate-only production D1 integrity audit.
 * Remote SQL is restricted to single SELECT statements. No row identifiers,
 * names, content, emails, URLs, tokens or other application values are exported.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = process.cwd();
const OUTPUT_DIR = resolve(ROOT, "../../artifacts/d1-data-integrity");
const DB_NAME = "gomogie-db";
const DB_ID = "83f2911c-59e7-42aa-8e60-2c2db361cff1";

function assertReadOnly(sql) {
  const normalized = sql.trim().replace(/^\uFEFF/, "");
  if (!/^(SELECT|WITH)\b/i.test(normalized)) throw new Error("Blocked non-read-only SQL.");
  if (/(;[\s\S]*\S)|\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|ATTACH|DETACH|VACUUM|PRAGMA)\b/i.test(normalized)) {
    throw new Error("Blocked multiple statements or a write/DDL keyword.");
  }
}

function rowsFrom(value) {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    const wrapped = value.flatMap(item =>
      item && typeof item === "object" && Array.isArray(item.results) ? item.results : []
    );
    if (wrapped.length || value.some(item => item && typeof item === "object" && Array.isArray(item?.results))) return wrapped;
    if (value.every(item => item && typeof item === "object" && !Array.isArray(item))) return value;
    for (const item of value) {
      const found = rowsFrom(item);
      if (found.length) return found;
    }
    return [];
  }
  if (Array.isArray(value.results)) {
    const nested = value.results.filter(item => item && typeof item === "object" && Array.isArray(item.results));
    if (nested.length || value.results.some(item => item && typeof item === "object" && Array.isArray(item?.results))) {
      return nested.flatMap(item => item.results);
    }
    return value.results;
  }
  for (const child of Object.values(value)) {
    const found = rowsFrom(child);
    if (found.length) return found;
  }
  return [];
}

function query(sql) {
  assertReadOnly(sql);
  const stdout = execFileSync("wrangler", [
    "d1", "execute", DB_NAME, "--remote", "--command", sql, "--json"
  ], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 10 * 1024 * 1024 });
  return rowsFrom(JSON.parse(stdout));
}

const config = readFileSync(join(ROOT, "wrangler.toml"), "utf8");
if (!config.includes('database_name = "' + DB_NAME + '"') || !config.includes('database_id = "' + DB_ID + '"')) {
  throw new Error("Configured D1 binding does not match the expected production database.");
}
if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
  throw new Error("Missing Cloudflare read-only credentials.");
}

const checks = {
  playlist_ownership: query(`WITH candidate_rows AS (
    SELECT mp.user_id, json_extract(entry.value,'$.id') AS playlist_id
    FROM music_playlists mp,
      json_each(CASE WHEN json_valid(mp.playlists_json) THEN mp.playlists_json ELSE '[]' END) AS entry
    WHERE typeof(json_extract(entry.value,'$.id'))='text'
      AND length(json_extract(entry.value,'$.id')) BETWEEN 1 AND 80
  ), candidate_summary AS (
    SELECT playlist_id, COUNT(DISTINCT user_id) AS owner_count
    FROM candidate_rows GROUP BY playlist_id
  ), privacy_summary AS (
    SELECT playlist_id, COUNT(DISTINCT user_id) AS owner_count
    FROM music_playlist_privacy GROUP BY playlist_id
  )
  SELECT
    (SELECT COUNT(*) FROM candidate_rows) AS playlist_snapshot_entries,
    (SELECT COUNT(*) FROM candidate_summary) AS distinct_snapshot_playlists,
    (SELECT COUNT(*) FROM candidate_summary WHERE owner_count>1) AS duplicate_snapshot_playlist_ids,
    (SELECT COUNT(*) FROM music_playlist_ownership) AS ownership_registry_rows,
    (SELECT COUNT(*) FROM music_playlist_ownership WHERE ownership_status='verified') AS ownership_verified_rows,
    (SELECT COUNT(*) FROM music_playlist_ownership WHERE ownership_status='quarantined') AS ownership_quarantined_rows,
    (SELECT COUNT(*) FROM candidate_summary c LEFT JOIN music_playlist_ownership o ON o.playlist_id=c.playlist_id WHERE o.playlist_id IS NULL) AS snapshot_without_ownership_rows,
    (SELECT COUNT(*) FROM music_playlist_ownership o LEFT JOIN candidate_summary c ON c.playlist_id=o.playlist_id WHERE c.playlist_id IS NULL) AS ownership_without_snapshot_rows,
    (SELECT COUNT(*) FROM music_playlist_privacy p LEFT JOIN music_playlist_ownership o ON o.playlist_id=p.playlist_id AND o.owner_user_id=p.user_id WHERE o.playlist_id IS NULL OR o.owner_user_id IS NULL) AS privacy_ownership_mismatch_rows,
    (SELECT COUNT(*) FROM privacy_summary WHERE owner_count>1) AS duplicate_privacy_playlist_ids,
    (SELECT COUNT(*) FROM music_playlist_privacy WHERE visibility='public') AS public_privacy_rows,
    (SELECT COUNT(*) FROM music_playlist_privacy WHERE visibility='private') AS private_privacy_rows`),
  playlist_ownership_diagnostics: query(`WITH candidate_rows AS (
    SELECT mp.user_id, json_extract(entry.value,'$.id') AS playlist_id
    FROM music_playlists mp, json_each(CASE WHEN json_valid(mp.playlists_json) THEN mp.playlists_json ELSE '[]' END) AS entry
    WHERE typeof(json_extract(entry.value,'$.id'))='text'
      AND length(json_extract(entry.value,'$.id')) BETWEEN 1 AND 80
  ), candidate_summary AS (
    SELECT playlist_id, COUNT(DISTINCT user_id) AS owner_count
    FROM candidate_rows GROUP BY playlist_id
  )
  SELECT o.ownership_status,
    COUNT(*) AS ownership_rows,
    SUM(CASE WHEN o.owner_user_id IS NULL THEN 1 ELSE 0 END) AS null_owner_rows,
    SUM(CASE WHEN c.playlist_id IS NOT NULL THEN 1 ELSE 0 END) AS rows_with_snapshot,
    SUM(CASE WHEN p.playlist_id IS NOT NULL THEN 1 ELSE 0 END) AS rows_with_privacy_record,
    SUM(CASE WHEN p.playlist_id IS NOT NULL AND p.user_id=o.owner_user_id THEN 1 ELSE 0 END) AS rows_with_matching_privacy_owner
  FROM music_playlist_ownership o
  LEFT JOIN candidate_summary c ON c.playlist_id=o.playlist_id
  LEFT JOIN music_playlist_privacy p ON p.playlist_id=o.playlist_id AND p.user_id=o.owner_user_id
  GROUP BY o.ownership_status`),
  admin_follow_integrity: query(`WITH admin AS (
    SELECT id FROM users WHERE lower(username)='gomogie' AND status='active'
  ), active_users AS (
    SELECT id FROM users WHERE status='active'
  )
  SELECT
    (SELECT COUNT(*) FROM admin) AS active_gomogie_admin_accounts,
    (SELECT COUNT(*) FROM users WHERE lower(username)='abea_skramz' AND status='active') AS active_legacy_admin_accounts,
    (SELECT COUNT(*) FROM active_users) AS active_user_accounts,
    (SELECT COUNT(*) FROM follows f JOIN admin a ON a.id=f.following_id WHERE f.status='accepted') AS accepted_admin_follow_rows,
    (SELECT COUNT(*) FROM active_users u JOIN admin a ON 1=1 WHERE u.id<>a.id AND NOT EXISTS (
      SELECT 1 FROM follows f WHERE f.follower_id=u.id AND f.following_id=a.id AND f.status='accepted'
    )) AS active_users_missing_admin_follow,
    (SELECT COUNT(*) FROM follows f JOIN admin a ON a.id=f.following_id WHERE f.follower_id=f.following_id) AS admin_self_follow_rows`),
  admin_follow_missing_cohorts: query(`WITH admin AS (
    SELECT id FROM users WHERE lower(username)='gomogie' AND status='active'
  )
  SELECT substr(u.created_at,1,7) AS account_created_month, COUNT(*) AS missing_follow_accounts
  FROM users u CROSS JOIN admin a
  WHERE u.status='active' AND u.id<>a.id
    AND NOT EXISTS (
      SELECT 1 FROM follows f
      WHERE f.follower_id=u.id AND f.following_id=a.id AND f.status='accepted'
    )
  GROUP BY substr(u.created_at,1,7)
  ORDER BY account_created_month`),
  admin_follow_missing_days: query(`WITH admin AS (
    SELECT id FROM users WHERE lower(username)='gomogie' AND status='active'
  )
  SELECT substr(u.created_at,1,10) AS account_created_day,
    COUNT(*) AS missing_follow_accounts
  FROM users u CROSS JOIN admin a
  WHERE u.status='active' AND u.id<>a.id
    AND NOT EXISTS (
      SELECT 1 FROM follows f
      WHERE f.follower_id=u.id AND f.following_id=a.id AND f.status='accepted'
    )
  GROUP BY substr(u.created_at,1,10)
  ORDER BY account_created_day`),
  community_seed_integrity: query(`WITH expected(slug) AS (VALUES
    ('rumah-renovasi-malaysia'),('bina-rumah-atas-tanah-sendiri'),('archicad-bim-malaysia'),
    ('fotografi-malaysia'),('muzik-santai-malaysia'),('usahawan-malaysia'),
    ('jalan-jalan-malaysia'),('teknologi-ai-malaysia'),('sembang-kelantan'),('foodies-malaysia')
  ), seeded AS (
    SELECT c.id,c.slug FROM communities c JOIN expected e ON e.slug=c.slug
  )
  SELECT
    (SELECT COUNT(*) FROM communities) AS total_communities,
    (SELECT COUNT(*) FROM seeded) AS expected_starter_communities_present,
    (SELECT COUNT(*) FROM expected e LEFT JOIN communities c ON c.slug=e.slug WHERE c.id IS NULL) AS expected_starter_communities_missing,
    (SELECT COUNT(*) FROM community_members m JOIN seeded s ON s.id=m.community_id) AS starter_community_memberships,
    (SELECT COUNT(*) FROM community_rules r WHERE r.id LIKE 'seed-rule-%') AS starter_seed_rules,
    (SELECT COUNT(*) FROM community_posts p JOIN seeded s ON s.id=p.community_id) AS posts_in_starter_communities`),
  marketplace_integrity: query(`SELECT
    (SELECT COUNT(*) FROM gomogie_marketplace_listings) AS listing_rows,
    (SELECT COUNT(*) FROM gomogie_marketplace_orders) AS order_rows,
    (SELECT COUNT(*) FROM gomogie_marketplace_auction_offers) AS auction_offer_rows,
    (SELECT COUNT(*) FROM gomogie_marketplace_bids) AS bid_rows,
    (SELECT COUNT(*) FROM gomogie_marketplace_orders WHERE payment_status IS NULL OR delivery_status IS NULL OR order_source IS NULL) AS orders_missing_lifecycle_values,
    (SELECT COUNT(*) FROM gomogie_marketplace_orders WHERE order_source='auction_winner') AS auction_winner_orders,
    (SELECT COUNT(*) FROM gomogie_marketplace_orders WHERE order_source='auction_second_chance') AS second_chance_orders,
    (SELECT COUNT(*) FROM gomogie_marketplace_auction_offers WHERE status='pending') AS pending_auction_offers`),
  marketplace_lifecycle_diagnostics: query(`SELECT status AS order_status,
    payment_status, delivery_status, COALESCE(fulfillment_method,'(null)') AS fulfillment_method,
    COUNT(*) AS order_count,
    SUM(CASE WHEN payment_confirmed_at IS NULL THEN 1 ELSE 0 END) AS missing_payment_timestamp,
    SUM(CASE WHEN received_at IS NULL THEN 1 ELSE 0 END) AS missing_received_timestamp
  FROM gomogie_marketplace_orders
  GROUP BY status,payment_status,delivery_status,fulfillment_method
  ORDER BY status,payment_status,delivery_status`),
  marketplace_legacy_completed_order_days: query(`SELECT
    substr(created_at,1,10) AS order_created_day,
    substr(updated_at,1,10) AS order_last_updated_day,
    COUNT(*) AS legacy_completed_orders
  FROM gomogie_marketplace_orders
  WHERE status='completed'
    AND payment_status='not_started'
    AND delivery_status='not_started'
    AND fulfillment_method IS NULL
    AND payment_confirmed_at IS NULL
    AND received_at IS NULL
  GROUP BY substr(created_at,1,10),substr(updated_at,1,10)
  ORDER BY order_created_day,order_last_updated_day`),
  marketplace_status_distribution: query(`SELECT 'listing_status' AS group_name,status AS group_value,COUNT(*) AS row_count
    FROM gomogie_marketplace_listings GROUP BY status
    UNION ALL
    SELECT 'order_status',status,COUNT(*) FROM gomogie_marketplace_orders GROUP BY status
    UNION ALL
    SELECT 'payment_status',payment_status,COUNT(*) FROM gomogie_marketplace_orders GROUP BY payment_status
    UNION ALL
    SELECT 'delivery_status',delivery_status,COUNT(*) FROM gomogie_marketplace_orders GROUP BY delivery_status
    UNION ALL
    SELECT 'auction_offer_status',status,COUNT(*) FROM gomogie_marketplace_auction_offers GROUP BY status`),
  news_source_integrity: query(`SELECT
    (SELECT COUNT(*) FROM gomogie_news_sources) AS total_news_sources,
    (SELECT COUNT(*) FROM gomogie_news_sources WHERE active=1) AS active_news_sources,
    (SELECT COUNT(*) FROM gomogie_news_sources WHERE active=0) AS inactive_news_sources,
    (SELECT COUNT(*) FROM gomogie_news_source_lifecycle) AS source_lifecycle_rows,
    (SELECT COUNT(*) FROM gomogie_news_source_lifecycle WHERE retired_at IS NOT NULL) AS retired_source_rows,
    (SELECT COUNT(*) FROM gomogie_news_source_events) AS source_event_rows,
    (SELECT COUNT(*) FROM gomogie_news_source_runs) AS source_run_rows`),
  news_source_event_distribution: query(`SELECT event_type,COUNT(*) AS row_count
    FROM gomogie_news_source_events GROUP BY event_type`),
  auto_post_scheduler: query(`SELECT
    COUNT(*) AS settings_rows,
    COALESCE(SUM(enabled),0) AS enabled_settings_rows,
    MIN(interval_minutes) AS configured_interval_minutes,
    MIN(max_posts) AS configured_max_posts,
    MIN(last_shared_count) AS last_shared_count_min,
    MAX(last_shared_count) AS last_shared_count_max
    FROM gomogie_admin_auto_post_settings`)
};

const report = {
  audit_type: "read-only-production-d1-aggregate-data-integrity",
  completed_at: new Date().toISOString(),
  production_database: { name: DB_NAME, id: DB_ID },
  safety: {
    sql_class: "single SELECT only",
    migration_apply_executed: false,
    ddl_executed: false,
    dml_executed: false,
    raw_application_rows_exported: false,
    user_identifiers_exported: false,
    application_content_exported: false
  },
  checks
};

mkdirSync(OUTPUT_DIR, { recursive: true });
const output = join(OUTPUT_DIR, "production-d1-data-integrity.json");
writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
const summary = [
  "# GomoGie Production D1 Aggregate Data Integrity Audit",
  "",
  "- Database: " + DB_NAME,
  "- Database ID: " + DB_ID,
  "- Completed: " + report.completed_at,
  "- SQL: single SELECT statements only",
  "- No migrations, DDL or DML executed",
  "- No raw application rows, user identifiers or application content exported",
  "",
  "## Aggregate checks",
  "",
  ...Object.entries(checks).map(([name, result]) => "### " + name + "\n\n```json\n" + JSON.stringify(result, null, 2) + "\n```"),
  ""
].join("\n");
writeFileSync(join(OUTPUT_DIR, "summary.md"), summary);
console.log(summary);
console.log("JSON report: " + output);
