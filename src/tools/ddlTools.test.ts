/**
 * Pure-validator smoke tests for the safe-additive DDL channels. Exercises
 * each validator with accepted + rejected inputs without touching the
 * database — validators are pulled out as standalone exports so we can test
 * them without a live connection or an ESM module-mock shim.
 *
 * Run with:  node dist/src/tools/ddlTools.test.js
 */

import {
  validateCreateType,
  validateCreateIndex,
  validateFunctionAndTrigger,
} from './ddlTools.js';

type Case = {
  label: string;
  run: () => void;
  expect: 'accept' | 'reject';
  errorContains?: string;
};

function mk(label: string, fn: () => void, expect: 'accept' | 'reject', errorContains?: string): Case {
  return { label, run: fn, expect, errorContains };
}

const cases: Case[] = [
  // ---- create_type ----
  mk(
    'create_type: simple enum',
    () => void validateCreateType("CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy')"),
    'accept'
  ),
  mk(
    'create_type: lowercase keywords',
    () => void validateCreateType("create type status as enum ('a','b')"),
    'accept'
  ),
  mk(
    'create_type: with trailing semicolon + whitespace',
    () => void validateCreateType("CREATE TYPE t1 AS ENUM ('x') ;  "),
    'accept'
  ),
  mk(
    'create_type: rejects DROP keyword anywhere in body',
    () => void validateCreateType("CREATE TYPE mood AS ENUM ('DROP', 'ok')"),
    'reject',
    'Disallowed keyword'
  ),
  mk(
    'create_type: rejects composite type',
    () => void validateCreateType('CREATE TYPE person AS (name text, age int)'),
    'reject',
    'AS ENUM'
  ),
  mk(
    'create_type: rejects multi-statement',
    () => void validateCreateType("CREATE TYPE a AS ENUM ('x'); CREATE TYPE b AS ENUM ('y')"),
    'reject',
    'Multi-statement'
  ),

  // ---- create_index ----
  mk(
    'create_index: simple',
    () => void validateCreateIndex('CREATE INDEX idx_users_email ON users (email)'),
    'accept'
  ),
  mk(
    'create_index: unique + if not exists',
    () => void validateCreateIndex(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_uniq ON accounts (tenant_id, slug)'
    ),
    'accept'
  ),
  mk(
    'create_index: partial with WHERE',
    () => void validateCreateIndex(
      'CREATE INDEX idx_active ON users (id) WHERE deleted_at IS NULL'
    ),
    'accept'
  ),
  mk(
    'create_index: identifier containing "drop" as substring is accepted',
    // Word-boundary regex treats underscore as a word character, so index
    // names like idx_drop_me do NOT trigger the DROP keyword check. This is
    // correct — banning any identifier containing "drop" would be too
    // aggressive. Real DROP keywords (standalone) are still rejected.
    () => void validateCreateIndex('CREATE INDEX idx_drop_me ON users (id)'),
    'accept'
  ),
  mk(
    'create_index: rejects REINDEX command (wrong starting token)',
    () => void validateCreateIndex('REINDEX INDEX idx_users_email'),
    'reject',
    'CREATE'
  ),
  mk(
    'create_index: rejects DROP keyword as standalone word',
    () => void validateCreateIndex(
      "CREATE INDEX idx_x ON users (id) WHERE kind = 'DROP'"
    ),
    'reject',
    'Disallowed keyword'
  ),
  mk(
    'create_index: rejects missing ON',
    () => void validateCreateIndex('CREATE INDEX idx_bad (email)'),
    'reject',
    'ON clause'
  ),

  // ---- create_function_and_trigger ----
  mk(
    'fn+trigger: simple audit immutability',
    () => void validateFunctionAndTrigger(
      `CREATE OR REPLACE FUNCTION audit_ledger_immutable() RETURNS TRIGGER AS $$
       BEGIN
         RAISE EXCEPTION 'ledger rows are append-only';
       END;
       $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER trg_ledger_no_update
         BEFORE UPDATE OR DELETE ON ledger_entries
         FOR EACH ROW EXECUTE FUNCTION audit_ledger_immutable()`
    ),
    'accept'
  ),
  mk(
    'fn+trigger: plain CREATE FUNCTION (no OR REPLACE)',
    () => void validateFunctionAndTrigger(
      `CREATE FUNCTION f1() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER trg_f1 AFTER INSERT ON t1 FOR EACH ROW EXECUTE FUNCTION f1()`
    ),
    'accept'
  ),
  mk(
    'fn+trigger: tagged dollar-quote body',
    () => void validateFunctionAndTrigger(
      `CREATE FUNCTION f2() RETURNS TRIGGER AS $body$ BEGIN RETURN NEW; END; $body$ LANGUAGE plpgsql`,
      `CREATE TRIGGER trg_f2 AFTER INSERT ON t2 FOR EACH ROW EXECUTE FUNCTION f2()`
    ),
    'accept'
  ),
  mk(
    'fn+trigger: rejects CREATE OR REPLACE TRIGGER',
    () => void validateFunctionAndTrigger(
      `CREATE FUNCTION f3() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql`,
      `CREATE OR REPLACE TRIGGER trg_f3 AFTER INSERT ON t3 FOR EACH ROW EXECUTE FUNCTION f3()`
    ),
    'reject',
    'CREATE TRIGGER'
  ),
  mk(
    'fn+trigger: rejects DROP in trigger',
    () => void validateFunctionAndTrigger(
      `CREATE FUNCTION f4() RETURNS TRIGGER AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql`,
      `DROP TRIGGER IF EXISTS trg_f4 ON t4`
    ),
    'reject',
    'CREATE TRIGGER'
  ),
  mk(
    'fn+trigger: rejects bogus first statement',
    () => void validateFunctionAndTrigger(
      `SELECT 1`,
      `CREATE TRIGGER trg_f5 AFTER INSERT ON t5 FOR EACH ROW EXECUTE FUNCTION f5()`
    ),
    'reject',
    'functionSql'
  ),
];

function main() {
  let pass = 0;
  let fail = 0;
  for (const c of cases) {
    try {
      c.run();
      if (c.expect === 'accept') {
        console.log(`PASS  ${c.label}`);
        pass++;
      } else {
        console.log(`FAIL  ${c.label} (expected reject, got accept)`);
        fail++;
      }
    } catch (err: any) {
      if (c.expect === 'reject') {
        if (c.errorContains && !err.message.includes(c.errorContains)) {
          console.log(
            `FAIL  ${c.label} (rejected as expected but message did not contain "${c.errorContains}": ${err.message})`
          );
          fail++;
        } else {
          console.log(`PASS  ${c.label} (rejected: ${err.message})`);
          pass++;
        }
      } else {
        console.log(`FAIL  ${c.label} (expected accept, got: ${err.message})`);
        fail++;
      }
    }
  }
  console.log(`\n${pass} passed, ${fail} failed, ${pass + fail} total`);
  if (fail > 0) process.exit(1);
}

main();
