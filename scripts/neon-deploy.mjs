import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { neon } from '@neondatabase/serverless';

const apiKey = process.env.NEON_API_KEY;
const projectName = process.env.NEON_PROJECT_NAME || 'elogistika';
const apiRoot = 'https://console.neon.tech/api/v2';

if (!apiKey) {
  throw new Error(
    'NEON_API_KEY topilmadi. GitHub repository Settings > Secrets and variables > Actions ichida NEON_API_KEY secret yarating.',
  );
}

async function neonApi(path, options = {}) {
  const response = await fetch(`${apiRoot}${path}`, {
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

console.log(`Neon project tekshirilmoqda: ${projectName}`);
const projectList = await neonApi('/projects?limit=100');
let project = (projectList.projects || []).find((item) => item.name === projectName);
let connectionString;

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

if (!connectionString) {
  throw new Error('Neon connection string qaytarmadi. Project role va database sozlamalarini tekshiring.');
}

// Connection string keyingi xato loglarida tasodifan ko'rinsa ham GitHub uni yashiradi.
console.log(`::add-mask::${connectionString}`);

const sql = neon(connectionString);
await sql.query(
  `CREATE TABLE IF NOT EXISTS app_schema_migrations (
     name text PRIMARY KEY,
     checksum text NOT NULL,
     applied_at timestamptz NOT NULL DEFAULT now()
   )`,
  [],
);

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
  const applied = await sql.query(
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
    continue;
  }

  console.log(`Qo'llanmoqda: ${migration.name}`);
  await sql.query(source, []);
  await sql.query(
    'INSERT INTO app_schema_migrations(name, checksum) VALUES ($1, $2)',
    [migration.name, checksum],
  );
  console.log(`Tayyor: ${migration.name}`);
}

console.log('Neon database sxemasi yangilandi.');
