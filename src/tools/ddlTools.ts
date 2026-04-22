import { dbExec } from '../db/index.js';
import { formatSuccessResponse } from '../utils/formatUtils.js';

/**
 * Shared guardrails applied to every safe-additive DDL channel:
 *  - Reject DROP / ALTER / TRUNCATE / REINDEX / REPLACE (where not explicitly
 *    permitted) anywhere in the body.
 *  - Reject multi-statement submissions. A single optional trailing semicolon
 *    (possibly followed by whitespace) is permitted; any other semicolon
 *    terminates a prior statement and is rejected.
 *
 * These checks are deliberately coarse: the MCP tool surface is intended for
 * the accounting project's migration workflow, not as a general SQL gateway.
 * Anything that smells like a destructive or destructive-adjacent operation
 * must go through out-of-band psql with human review.
 */

const BANNED_KEYWORDS_DEFAULT = ['DROP', 'ALTER', 'REPLACE', 'TRUNCATE', 'REINDEX'];

function assertNoBannedKeywords(sql: string, banned: string[]): void {
  const upper = sql.toUpperCase();
  for (const kw of banned) {
    // Word-boundary match so we don't choke on substrings like "dropdown_value"
    const re = new RegExp(`\\b${kw}\\b`);
    if (re.test(upper)) {
      throw new Error(`Disallowed keyword in DDL: ${kw}`);
    }
  }
}

function assertSingleStatement(sql: string): void {
  // Strip a single trailing semicolon + whitespace.
  const stripped = sql.replace(/;\s*$/, '');
  if (stripped.includes(';')) {
    throw new Error('Multi-statement submissions are not allowed; submit one statement per call.');
  }
}

function normalizeTokens(sql: string): string[] {
  // Collapse whitespace, uppercase, split. Good enough for first-N-tokens
  // prefix checks; we never hand this tokenization to the database.
  return sql.trim().replace(/\s+/g, ' ').toUpperCase().split(' ');
}

/**
 * Pure validator for create_type. Throws on invalid input, returns the
 * trimmed query string on success. Exported for unit testing without a DB
 * connection.
 */
export function validateCreateType(query: string): string {
  if (typeof query !== 'string' || !query.trim()) {
    throw new Error('query is required');
  }

  const trimmed = query.trim();
  const tokens = normalizeTokens(trimmed);

  if (tokens.length < 2 || tokens[0] !== 'CREATE' || tokens[1] !== 'TYPE') {
    throw new Error('Only CREATE TYPE statements are allowed with create_type');
  }

  // Must be an enum definition specifically. Composite types, ranges, and
  // base types are intentionally out of scope for the safe-additive channel.
  if (!/\bAS\s+ENUM\b/i.test(trimmed)) {
    throw new Error('create_type only supports CREATE TYPE ... AS ENUM (...) statements');
  }

  assertNoBannedKeywords(trimmed, BANNED_KEYWORDS_DEFAULT);
  assertSingleStatement(trimmed);

  return trimmed;
}

/**
 * Create a PostgreSQL enum type.
 *
 * Accepts only: CREATE TYPE <name> AS ENUM (...)
 * Rejects: CREATE OR REPLACE TYPE, ALTER TYPE, DROP TYPE, multi-statement.
 */
export async function createType(query: string) {
  try {
    const trimmed = validateCreateType(query);
    await dbExec(trimmed);
    return formatSuccessResponse({ success: true, message: 'Type created successfully' });
  } catch (error: any) {
    throw new Error(`SQL Error: ${error.message}`);
  }
}

/**
 * Pure validator for create_index. Throws on invalid input, returns the
 * trimmed query string on success. Exported for unit testing.
 */
export function validateCreateIndex(query: string): string {
  if (typeof query !== 'string' || !query.trim()) {
    throw new Error('query is required');
  }

  const trimmed = query.trim();
  const tokens = normalizeTokens(trimmed);

  if (tokens.length < 2 || tokens[0] !== 'CREATE') {
    throw new Error('Only CREATE [UNIQUE] INDEX statements are allowed with create_index');
  }

  if (tokens[1] === 'UNIQUE') {
    if (tokens.length < 3 || tokens[2] !== 'INDEX') {
      throw new Error('Expected CREATE UNIQUE INDEX ...');
    }
  } else if (tokens[1] !== 'INDEX') {
    throw new Error('Expected CREATE INDEX or CREATE UNIQUE INDEX');
  }

  // The statement must target a table — i.e. contain an " ON " clause
  // somewhere after the name. We only need a presence check because the
  // database will reject anything syntactically malformed.
  if (!/\bON\b/i.test(trimmed)) {
    throw new Error('CREATE INDEX statement must contain an ON clause');
  }

  assertNoBannedKeywords(trimmed, BANNED_KEYWORDS_DEFAULT);
  assertSingleStatement(trimmed);

  return trimmed;
}

/**
 * Create a PostgreSQL index.
 *
 * Accepts: CREATE [UNIQUE] INDEX [IF NOT EXISTS] <name> ON <table> (...)
 * Rejects: DROP INDEX, ALTER INDEX, REINDEX, multi-statement.
 */
export async function createIndex(query: string) {
  try {
    const trimmed = validateCreateIndex(query);
    await dbExec(trimmed);
    return formatSuccessResponse({ success: true, message: 'Index created successfully' });
  } catch (error: any) {
    throw new Error(`SQL Error: ${error.message}`);
  }
}

/**
 * Create a paired PostgreSQL function + trigger.
 *
 * Intended for narrow audit-immutability style use cases where a trigger
 * function must be defined before the trigger that references it. The
 * function is executed first; if the trigger creation then fails, the
 * function is left in place (harmless) and the trigger error is returned.
 *
 * CREATE OR REPLACE FUNCTION is allowed because trigger helpers need to be
 * idempotent across migration reruns. CREATE TRIGGER does not allow OR
 * REPLACE — replacing a trigger requires a prior DROP TRIGGER, which is not
 * safe-additive. Callers must use unique trigger names.
 */
/**
 * Pure validator for create_function_and_trigger. Throws on invalid input,
 * returns `{ fn, trg }` trimmed on success. Exported for unit testing.
 */
export function validateFunctionAndTrigger(
  functionSql: string,
  triggerSql: string,
): { fn: string; trg: string } {
  if (typeof functionSql !== 'string' || !functionSql.trim()) {
    throw new Error('functionSql is required');
  }
  if (typeof triggerSql !== 'string' || !triggerSql.trim()) {
    throw new Error('triggerSql is required');
  }

  const fnTrim = functionSql.trim();
  const trgTrim = triggerSql.trim();

  // Function: must begin with CREATE FUNCTION or CREATE OR REPLACE FUNCTION.
  {
    const fnTokens = normalizeTokens(fnTrim);
    const startsWithCreateFn =
      fnTokens[0] === 'CREATE' && fnTokens[1] === 'FUNCTION';
    const startsWithCreateOrReplaceFn =
      fnTokens[0] === 'CREATE' &&
      fnTokens[1] === 'OR' &&
      fnTokens[2] === 'REPLACE' &&
      fnTokens[3] === 'FUNCTION';

    if (!startsWithCreateFn && !startsWithCreateOrReplaceFn) {
      throw new Error(
        'functionSql must start with CREATE FUNCTION or CREATE OR REPLACE FUNCTION'
      );
    }
  }

  // For the function body we whitelist REPLACE (because CREATE OR REPLACE
  // is permitted) but still reject DROP / ALTER / TRUNCATE.
  assertNoBannedKeywords(fnTrim, ['DROP', 'ALTER', 'TRUNCATE']);

  // Trigger: must begin with CREATE TRIGGER (no OR REPLACE).
  {
    const trgTokens = normalizeTokens(trgTrim);
    if (trgTokens[0] !== 'CREATE' || trgTokens[1] !== 'TRIGGER') {
      throw new Error(
        'triggerSql must start with CREATE TRIGGER (OR REPLACE is not supported — pick a unique trigger name)'
      );
    }
  }
  assertNoBannedKeywords(trgTrim, ['DROP', 'ALTER', 'TRUNCATE', 'REPLACE']);

  // Both inputs must be single statements. Function bodies can legally
  // contain semicolons inside $$ ... $$ delimited code blocks, so we
  // strip those out before checking.
  assertSingleStatementAllowingDollarQuotes(fnTrim);
  assertSingleStatement(trgTrim);

  return { fn: fnTrim, trg: trgTrim };
}

export async function createFunctionAndTrigger(functionSql: string, triggerSql: string) {
  try {
    const { fn, trg } = validateFunctionAndTrigger(functionSql, triggerSql);

    // Execute function first. If it fails, surface that error directly.
    await dbExec(fn);

    // Execute trigger. If it fails, leave the function in place and report.
    try {
      await dbExec(trg);
    } catch (triggerErr: any) {
      throw new Error(
        `Function created, but trigger creation failed: ${triggerErr.message}. The function has been left in place; delete it manually if needed.`
      );
    }

    return formatSuccessResponse({
      success: true,
      message: 'Function and trigger created successfully',
    });
  } catch (error: any) {
    throw new Error(`SQL Error: ${error.message}`);
  }
}

/**
 * Single-statement check that tolerates $$-quoted function bodies. PL/pgSQL
 * function bodies are commonly wrapped in $$ ... $$ (or $tag$ ... $tag$) and
 * will legitimately contain semicolons for inner statements. We strip the
 * dollar-quoted regions before doing the outer semicolon check.
 */
function assertSingleStatementAllowingDollarQuotes(sql: string): void {
  // Remove $$-delimited regions first, then $tag$-delimited regions. Doing
  // them separately sidesteps JS regex edge cases around backreferences to
  // optional empty capture groups.
  let cleaned = sql.replace(/\$\$[\s\S]*?\$\$/g, '');
  cleaned = cleaned.replace(/\$([A-Za-z_][A-Za-z0-9_]*)\$[\s\S]*?\$\1\$/g, '');
  assertSingleStatement(cleaned);
}
