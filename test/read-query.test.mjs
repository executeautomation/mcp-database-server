// read_query and export_query must not change the database, whatever the query text says.
// SQLite always runs. Postgres and MySQL run when TEST_PG_* / TEST_MYSQL_* are set, e.g.:
//   docker run -d -e POSTGRES_PASSWORD=pw -p 55432:5432 postgres:16
//   TEST_PG_HOST=127.0.0.1 TEST_PG_PORT=55432 TEST_PG_USER=postgres TEST_PG_PASSWORD=pw npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initDatabase, closeDatabase, dbAll, dbExec } from '../dist/src/db/index.js';
import { readQuery, exportQuery } from '../dist/src/tools/queryTools.js';

const rows = (res) => JSON.parse(res.content[0].text);
const count = async () => Number((await dbAll('SELECT COUNT(*) AS n FROM rq_accounts'))[0].n);

async function checkReadOnly(t, { seed, writes }) {
  await dbExec(seed);
  const before = await count();
  assert.equal(before, 2);

  // Normal reads still work
  assert.deepEqual(rows(await readQuery('SELECT id FROM rq_accounts ORDER BY id')).map(r => Number(r.id)), [1, 2]);
  const csv = await exportQuery('SELECT id FROM rq_accounts ORDER BY id', 'csv');
  assert.match(csv.content[0].text, /^id\n1\n2/);

  for (const q of writes) {
    await t.test(q, async () => {
      await readQuery(q).catch(() => {});
      await exportQuery(q, 'json').catch(() => {});
      assert.equal(await count(), before, `rows changed after: ${q}`);
    });
  }
}

test('sqlite: read_query leaves the database unchanged', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rq-')), 'test.db');
  await initDatabase(file, 'sqlite');
  try {
    await checkReadOnly(t, {
      seed: "CREATE TABLE rq_accounts(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO rq_accounts VALUES (1,'a'),(2,'b');",
      writes: ['SELECT 1; DELETE FROM rq_accounts'],
    });
  } finally { await closeDatabase(); }
});

const pg = process.env.TEST_PG_HOST && {
  host: process.env.TEST_PG_HOST, port: Number(process.env.TEST_PG_PORT || 5432),
  database: process.env.TEST_PG_DATABASE || 'postgres', user: process.env.TEST_PG_USER, password: process.env.TEST_PG_PASSWORD,
};
test('postgresql: read_query runs one statement in a read-only transaction', { skip: !pg && 'TEST_PG_HOST not set' }, async (t) => {
  await initDatabase(pg, 'postgresql');
  try {
    await checkReadOnly(t, {
      seed: `DROP TABLE IF EXISTS rq_accounts; DROP FUNCTION IF EXISTS rq_purge();
        CREATE TABLE rq_accounts(id int PRIMARY KEY, name text); INSERT INTO rq_accounts VALUES (1,'a'),(2,'b');
        CREATE FUNCTION rq_purge() RETURNS bigint LANGUAGE sql AS $$ WITH d AS (DELETE FROM rq_accounts RETURNING 1) SELECT count(*) FROM d $$;`,
      writes: [
        'SELECT 1; DELETE FROM rq_accounts',
        'SELECT 1; COMMIT; DELETE FROM rq_accounts',
        'SELECT rq_purge()',
      ],
    });
  } finally { await dbExec('DROP TABLE IF EXISTS rq_accounts; DROP FUNCTION IF EXISTS rq_purge();'); await closeDatabase(); }
});

const my = process.env.TEST_MYSQL_HOST && {
  host: process.env.TEST_MYSQL_HOST, port: Number(process.env.TEST_MYSQL_PORT || 3306),
  database: process.env.TEST_MYSQL_DATABASE, user: process.env.TEST_MYSQL_USER, password: process.env.TEST_MYSQL_PASSWORD,
};
test('mysql: read_query runs in a read-only transaction', { skip: !my && 'TEST_MYSQL_HOST not set' }, async (t) => {
  await initDatabase(my, 'mysql');
  try {
    // Needs log_bin_trust_function_creators=1 (or SUPER) to create the function when binary logging is on
    await checkReadOnly(t, {
      seed: `DROP TABLE IF EXISTS rq_accounts; DROP FUNCTION IF EXISTS rq_purge;
        CREATE TABLE rq_accounts(id int PRIMARY KEY, name text); INSERT INTO rq_accounts VALUES (1,'a'),(2,'b');
        CREATE FUNCTION rq_purge() RETURNS INT MODIFIES SQL DATA BEGIN DELETE FROM rq_accounts; RETURN ROW_COUNT(); END;`,
      writes: ['SELECT 1; DELETE FROM rq_accounts', 'SELECT rq_purge()'],
    });
  } finally { await dbExec('DROP TABLE IF EXISTS rq_accounts; DROP FUNCTION IF EXISTS rq_purge;'); await closeDatabase(); }
});
