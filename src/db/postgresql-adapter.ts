import { DbAdapter } from "./adapter.js";
import pg from 'pg';

// Default timeouts (in milliseconds)
const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000;           // 30 s — kills runaway queries
const DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT_MS = 60_000; // 60 s — kills forgotten transactions
const DEFAULT_IDLE_TIMEOUT_MS = 10_000;                // 10 s — release idle pool connections
const DEFAULT_CONNECTION_TIMEOUT_MS = 30_000;          // 30 s — give up connecting

/**
 * PostgreSQL database adapter implementation
 *
 * Uses pg.Pool (max 1) instead of a bare pg.Client so that:
 *  - idle connections are reaped after idleTimeoutMillis
 *  - statement_timeout prevents queries from running forever
 *  - idle_in_transaction_session_timeout kills abandoned transactions
 */
export class PostgresqlAdapter implements DbAdapter {
  private pool: pg.Pool | null = null;
  private host: string;
  private database: string;
  private poolConfig: pg.PoolConfig;

  constructor(connectionInfo: {
    host: string;
    database: string;
    user?: string;
    password?: string;
    port?: number;
    ssl?: boolean | object;
    options?: any;
    connectionTimeout?: number;
    statementTimeout?: number;
    idleTimeout?: number;
  }) {
    this.host = connectionInfo.host;
    this.database = connectionInfo.database;

    const statementTimeout = connectionInfo.statementTimeout || DEFAULT_STATEMENT_TIMEOUT_MS;

    this.poolConfig = {
      host: connectionInfo.host,
      database: connectionInfo.database,
      port: connectionInfo.port || 5432,
      user: connectionInfo.user,
      password: connectionInfo.password,
      ssl: connectionInfo.ssl,
      // Single connection — MCP server is single-threaded
      max: 1,
      connectionTimeoutMillis: connectionInfo.connectionTimeout || DEFAULT_CONNECTION_TIMEOUT_MS,
      idleTimeoutMillis: connectionInfo.idleTimeout || DEFAULT_IDLE_TIMEOUT_MS,
      // Server-side timeouts applied to every connection
      statement_timeout: statementTimeout,
      idle_in_transaction_session_timeout: DEFAULT_IDLE_IN_TRANSACTION_TIMEOUT_MS,
    } as pg.PoolConfig;
  }

  /**
   * Initialize PostgreSQL connection pool
   */
  async init(): Promise<void> {
    try {
      console.error(`[INFO] Connecting to PostgreSQL: ${this.host}, Database: ${this.database}`);
      console.error(`[DEBUG] Pool config:`, {
        host: this.host,
        database: this.database,
        port: this.poolConfig.port,
        user: this.poolConfig.user,
        max: this.poolConfig.max,
        connectionTimeoutMillis: this.poolConfig.connectionTimeoutMillis,
        idleTimeoutMillis: this.poolConfig.idleTimeoutMillis,
        ssl: !!this.poolConfig.ssl,
      });

      this.pool = new pg.Pool(this.poolConfig);

      // Log pool errors instead of crashing
      this.pool.on('error', (err) => {
        console.error('[ERROR] Unexpected pool client error:', err.message);
      });

      // Verify connectivity
      const client = await this.pool.connect();
      try {
        await client.query('SELECT 1');
      } finally {
        client.release();
      }
      console.error(`[INFO] PostgreSQL connection pool ready`);
    } catch (err) {
      console.error(`[ERROR] PostgreSQL connection error: ${(err as Error).message}`);
      throw new Error(`Failed to connect to PostgreSQL: ${(err as Error).message}`);
    }
  }

  /**
   * Execute a SQL query and get all results
   */
  async all(query: string, params: any[] = []): Promise<any[]> {
    if (!this.pool) {
      throw new Error("Database not initialized");
    }

    try {
      const preparedQuery = query.replace(/\?/g, (_, i) => `$${i + 1}`);
      const result = await this.pool.query(preparedQuery, params);
      return result.rows;
    } catch (err) {
      throw new Error(`PostgreSQL query error: ${(err as Error).message}`);
    }
  }

  /**
   * Execute a SQL query that modifies data
   */
  async run(query: string, params: any[] = []): Promise<{ changes: number, lastID: number }> {
    if (!this.pool) {
      throw new Error("Database not initialized");
    }

    try {
      const preparedQuery = query.replace(/\?/g, (_, i) => `$${i + 1}`);

      let lastID = 0;
      let changes = 0;

      if (query.trim().toUpperCase().startsWith('INSERT')) {
        const returningQuery = preparedQuery.includes('RETURNING')
          ? preparedQuery
          : `${preparedQuery} RETURNING id`;

        const result = await this.pool.query(returningQuery, params);
        changes = result.rowCount || 0;
        lastID = result.rows[0]?.id || 0;
      } else {
        const result = await this.pool.query(preparedQuery, params);
        changes = result.rowCount || 0;
      }

      return { changes, lastID };
    } catch (err) {
      throw new Error(`PostgreSQL query error: ${(err as Error).message}`);
    }
  }

  /**
   * Execute multiple SQL statements
   */
  async exec(query: string): Promise<void> {
    if (!this.pool) {
      throw new Error("Database not initialized");
    }

    try {
      await this.pool.query(query);
    } catch (err) {
      throw new Error(`PostgreSQL batch error: ${(err as Error).message}`);
    }
  }

  /**
   * Close the connection pool — releases all connections back to the server
   */
  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  /**
   * Get database metadata
   */
  getMetadata(): { name: string, type: string, server: string, database: string } {
    return {
      name: "PostgreSQL",
      type: "postgresql",
      server: this.host,
      database: this.database
    };
  }

  /**
   * Get database-specific query for listing tables
   */
  getListTablesQuery(): string {
    return "SELECT table_name as name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name";
  }

  /**
   * Get database-specific query for describing a table
   */
  getDescribeTableQuery(tableName: string): string {
    return `
      SELECT 
        c.column_name as name,
        c.data_type as type,
        CASE WHEN c.is_nullable = 'NO' THEN 1 ELSE 0 END as notnull,
        CASE WHEN pk.constraint_name IS NOT NULL THEN 1 ELSE 0 END as pk,
        c.column_default as dflt_value
      FROM 
        information_schema.columns c
      LEFT JOIN 
        information_schema.key_column_usage kcu 
        ON c.table_name = kcu.table_name AND c.column_name = kcu.column_name
      LEFT JOIN 
        information_schema.table_constraints pk 
        ON kcu.constraint_name = pk.constraint_name AND pk.constraint_type = 'PRIMARY KEY'
      WHERE 
        c.table_name = '${tableName}'
        AND c.table_schema = 'public'
      ORDER BY 
        c.ordinal_position
    `;
  }
}
