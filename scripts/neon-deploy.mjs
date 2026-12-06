import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { Pool } from '@neondatabase/serverless';

const apiKey = process.env.NEON_API_KEY;
const projectName = process.env.NEON_PROJECT_NAME || 'elogistika';
const apiRoot = 'https://console.neon.tech/api/v2';

const vercelBuild = process.argv.includes('--vercel-build');
if (vercelBuild && process.env.VERCEL_ENV !== 'production') {
  console.log('Preview/local build: production database migratsiyasi bajarilmaydi.');
  process.exit(0);
}
let connectionString = process.env.NEON_MIGRATION_DATABASE_URL;
const cleanupOnly = !vercelBuild && process.env.NEON_CLEANUP_ONLY === 'true';
if (vercelBuild) {
  const runtimeUrl = process.env.DATABASE_URL;
  if (!runtimeUrl) throw new Error('Production DATABASE_URL sozlanmagan. Vercel Environment Variables ichida Neon ulanishini kiriting.');
  connectionString ||= runtimeUrl;
  // Never migrate a different Neon branch/database from the one this deploy uses.
  const databaseTarget = (value) => {
    let url;
    try { url = new URL(value); }
    catch { throw new Error('Neon ulanish URL formati noto‘g‘ri. Environment Variables qiymatini tekshiring.'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Neon ulanishi PostgreSQL URL bo‘lishi kerak.');
    return url.hostname.replace(/-pooler(?=\.)/, '') + ':' + (url.port || '5432') + url.pathname;
  };
  if (databaseTarget(connectionString) !== databaseTarget(runtimeUrl)) {
    throw new Error('NEON_MIGRATION_DATABASE_URL va DATABASE_URL bir xil Neon branch va databasega tegishli bo‘lishi kerak.');
  }
  console.log('Production bazasi yangi kod ishga tushishidan oldin yangilanmoqda.');
}
if (!apiKey && !connectionString) {
  throw new Error(
    'GitHub Actions Secrets ichida NEON_MIGRATION_DATABASE_URL yoki NEON_API_KEY kiriting. Migratsiya ilova ishlatayotgan bazaga tegishli bo‘lsin.',
  );
}

async function neonApi(path, options = {}) {
  const response = await fetch(`${apiRoot}${path}`, {
    signal: AbortSignal.timeout(15000),
    ...options,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = payload.message || payload.error || `HTTP ${response.status}`;
    throw new Error(`Neon API xatosi: ${reason}`);
  }
  return payload;
}

if (!connectionString) {
console.log(`Neon project tekshirilmoqda: ${projectName}`);
const projectList = await neonApi('/projects?limit=100');
let project = (projectList.projects || []).find((item) => item.name === projectName);

if (!project) {
  console.log('Neon project mavjud emas. Yangi project yaratilmoqda...');
  const created = await neonApi('/projects', {
    method: 'POST',
    body: { project: { name: projectName } },
  });
  project = created.project;
  connectionString =
    created.connection_uris?.find((item) => item.connection_uri?.includes('-pooler.'))
      ?.connection_uri || created.connection_uris?.[0]?.connection_uri;
  console.log(`Neon project yaratildi: ${project.id}`);
} else {
  console.log(`Mavjud Neon project ishlatiladi: ${project.id}`);
}

if (!connectionString) {
  const parameters = new URLSearchParams({
    database_name: 'neondb',
    role_name: 'neondb_owner',
    pooled: 'true',
  });
  const connection = await neonApi(
    `/projects/${encodeURIComponent(project.id)}/connection_uri?${parameters}`,
  );
  connectionString = connection.uri || connection.connection_uri;
}
}

if (!connectionString) {
  throw new Error('Neon connection string qaytarmadi. Project role va database sozlamalarini tekshiring.');
}

// Connection string keyingi xato loglarida tasodifan ko'rinsa ham GitHub uni yashiradi.
if (process.env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${connectionString}`);

const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 15000 });
const client = await pool.connect();
try {
if (!cleanupOnly) {
await client.query('BEGIN');
try {
await client.query("SET LOCAL lock_timeout = '15s'");
await client.query("SELECT pg_advisory_xact_lock(hashtext('elogistika-schema-migrations'))");
await client.query(
  `CREATE TABLE IF NOT EXISTS app_schema_migrations (
     name text PRIMARY KEY,
     checksum text NOT NULL,
     applied_at timestamptz NOT NULL DEFAULT now()
   )`,
  [],
);
await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
}

const migrationFiles = [{ name: '001_schema.sql', path: 'schema.sql' }];
if (existsSync('migrations')) {
  const names = (await readdir('migrations'))
    .filter((name) => /^\d+_.+\.sql$/i.test(name))
    .sort((a, b) => a.localeCompare(b, 'en'));
  migrationFiles.push(...names.map((name) => ({ name, path: `migrations/${name}` })));
}

for (const migration of migrationFiles) {
  const source = await readFile(migration.path, 'utf8');
  const checksum = createHash('sha256').update(source).digest('hex');
  await client.query('BEGIN');
  try {
  await client.query("SET LOCAL lock_timeout = '15s'");
  await client.query("SELECT pg_advisory_xact_lock(hashtext('elogistika-schema-migrations'))");
  const { rows: applied } = await client.query(
    'SELECT checksum FROM app_schema_migrations WHERE name = $1',
    [migration.name],
  );

  if (applied.length) {
    if (applied[0].checksum !== checksum) {
      throw new Error(
        `${migration.path} oldin production bazaga qo'llangan, lekin keyin o'zgartirilgan. ` +
          `Eski migratsiyani tahrirlamang; migrations papkasiga navbatdagi raqam bilan yangi SQL fayl qo'shing.`,
      );
    }
    console.log(`O'tkazib yuborildi: ${migration.name}`);
    await client.query('COMMIT');
    continue;
  }

  console.log(`Qo'llanmoqda: ${migration.name}`);
  // Historical files have standalone SQL transaction wrappers. The runner
  // owns that transaction so the migration and its checksum commit together.
  const statements = source.replace(/^(?:BEGIN|COMMIT);[ \t]*\r?$/gm, '');
  await client.query(statements);
  await client.query(
    'INSERT INTO app_schema_migrations(name, checksum) VALUES ($1, $2)',
    [migration.name, checksum],
  );
  await client.query('COMMIT');
  console.log(`Tayyor: ${migration.name}`);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

// Readiness is checked against the actual database, not only the migration ledger.
await client.query('SELECT stops,route_guides,cargo_lots,handling,private_handling FROM listings LIMIT 0');
await client.query('SELECT quote,amendment,terms_revision,cancellation_reason FROM bookings LIMIT 0');
await client.query('SELECT user_id,vehicle,route_alert,notify_trips FROM logistics_preferences LIMIT 0');
await client.query('SELECT id FROM trip_notifications LIMIT 0');
await client.query('SELECT kind,chat_id,settings FROM telegram_destinations LIMIT 0');
await client.query('SELECT listing_id,destination_kind,message_id FROM telegram_listing_posts LIMIT 0');
console.log('Neon database sxemasi yangilandi va tekshirildi.');
}
if (!vercelBuild) {
for (const [table, primaryKey, condition] of [
  ['sessions', 'token_hash', 'expires_at < now()'],
  ['admin_sessions', 'token_hash', 'expires_at < now()'],
  ['rate_limits', 'key', 'reset_at < now()'],
  ['telegram_updates', 'update_id', "processed_at < now() - interval '14 days'"],
  ['phone_verifications', 'id', "expires_at < now() - interval '7 days'"],
  ['password_resets', 'id', "expires_at < now() - interval '7 days'"],
]) {
  await client.query(`DELETE FROM ${table} WHERE ${primaryKey} IN (
    SELECT ${primaryKey} FROM ${table} WHERE ${condition} LIMIT 1000 FOR UPDATE SKIP LOCKED
  )`);
}
console.log('Muddati tugagan yordamchi yozuvlar tozalandi.');
const { rows: dispatchReady } = await client.query("SELECT to_regclass('trip_notifications') IS NOT NULL AS ready");
if (dispatchReady[0]?.ready) {
  await client.query(`DELETE FROM trip_notifications WHERE id IN (
    SELECT id FROM trip_notifications WHERE ready_at < now() - interval '14 days' LIMIT 1000 FOR UPDATE SKIP LOCKED
  )`);
  await client.query(`DELETE FROM trip_handover_codes WHERE booking_id IN (
    SELECT booking_id FROM trip_handover_codes WHERE expires_at < now() - interval '7 days' LIMIT 1000 FOR UPDATE SKIP LOCKED
  )`);
}
}
} finally {
  client.release();
  await pool.end();
}
