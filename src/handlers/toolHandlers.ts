import { formatErrorResponse } from '../utils/formatUtils.js';

// Import all tool implementations
import { readQuery, writeQuery, exportQuery } from '../tools/queryTools.js';
import { createTable, alterTable, dropTable, listTables, describeTable } from '../tools/schemaTools.js';
import { createType, createIndex, createFunctionAndTrigger } from '../tools/ddlTools.js';
import { appendInsight, listInsights } from '../tools/insightTools.js';

/**
 * Handle listing available tools
 * @returns List of available tools
 */
export function handleListTools() {
  return {
    tools: [
      {
        name: "read_query",
        description: "Execute SELECT queries to read data from the database",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
          },
          required: ["query"],
        },
      },
      {
        name: "write_query",
        description: "Execute INSERT, UPDATE, or DELETE queries",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
          },
          required: ["query"],
        },
      },
      {
        name: "create_table",
        description: "Create new tables in the database",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
          },
          required: ["query"],
        },
      },
      {
        name: "alter_table",
        description: "Modify existing table schema (add columns, rename tables, etc.)",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
          },
          required: ["query"],
        },
      },
      {
        name: "drop_table",
        description: "Remove a table from the database with safety confirmation",
        inputSchema: {
          type: "object",
          properties: {
            table_name: { type: "string" },
            confirm: { type: "boolean" },
          },
          required: ["table_name", "confirm"],
        },
      },
      {
        name: "create_type",
        description:
          "Create a new PostgreSQL enum type. Only CREATE TYPE ... AS ENUM (...) statements are allowed. Safe-additive only; no CREATE OR REPLACE, no ALTER TYPE, no DROP TYPE.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
          },
          required: ["query"],
        },
      },
      {
        name: "create_index",
        description:
          "Create a PostgreSQL index. Allows CREATE [UNIQUE] INDEX [IF NOT EXISTS] ... ON ... (...). Safe-additive only.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
          },
          required: ["query"],
        },
      },
      {
        name: "create_function_and_trigger",
        description:
          "Create paired PostgreSQL function + trigger for audit-immutability and similar append-only enforcement. Accepts two separate statements. Function runs first, then trigger; CREATE OR REPLACE is allowed for the function (trigger helpers must be idempotent) but not for the trigger (pick a unique trigger name).",
        inputSchema: {
          type: "object",
          properties: {
            functionSql: { type: "string" },
            triggerSql: { type: "string" },
          },
          required: ["functionSql", "triggerSql"],
        },
      },
      {
        name: "export_query",
        description: "Export query results to various formats (CSV, JSON)",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string" },
            format: { type: "string", enum: ["csv", "json"] },
          },
          required: ["query", "format"],
        },
      },
      {
        name: "list_tables",
        description: "Get a list of all tables in the database",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "describe_table",
        description: "View schema information for a specific table",
        inputSchema: {
          type: "object",
          properties: {
            table_name: { type: "string" },
          },
          required: ["table_name"],
        },
      },
      {
        name: "append_insight",
        description: "Add a business insight to the memo",
        inputSchema: {
          type: "object",
          properties: {
            insight: { type: "string" },
          },
          required: ["insight"],
        },
      },
      {
        name: "list_insights",
        description: "List all business insights in the memo",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
    ],
  };
}

/**
 * Handle tool call requests
 * @param name Name of the tool to call
 * @param args Arguments for the tool
 * @returns Tool execution result
 */
export async function handleToolCall(name: string, args: any) {
  try {
    switch (name) {
      case "read_query":
        return await readQuery(args.query);
      
      case "write_query":
        return await writeQuery(args.query);
      
      case "create_table":
        return await createTable(args.query);
      
      case "alter_table":
        return await alterTable(args.query);
      
      case "drop_table":
        return await dropTable(args.table_name, args.confirm);

      case "create_type":
        return await createType(args.query);

      case "create_index":
        return await createIndex(args.query);

      case "create_function_and_trigger":
        return await createFunctionAndTrigger(args.functionSql, args.triggerSql);

      case "export_query":
        return await exportQuery(args.query, args.format);
      
      case "list_tables":
        return await listTables();
      
      case "describe_table":
        return await describeTable(args.table_name);
      
      case "append_insight":
        return await appendInsight(args.insight);
      
      case "list_insights":
        return await listInsights();
      
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error: any) {
    return formatErrorResponse(error);
  }
} 