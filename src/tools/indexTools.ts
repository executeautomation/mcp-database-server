import {
  dbAll,
  getDatabaseMetadata,
  getDescribeIndexQuery,
  getListIndexesQuery,
} from "../db/index.js";
import { formatSuccessResponse } from "../utils/formatUtils.js";

/**
 * Interface for index information
 */
interface IndexInfo {
  name: string;
  table_name: string;
  columns: string[];
  unique: boolean;
  type?: string;
  method?: string;
  primary?: boolean;
}

/**
 * List all indexes in the database
 * @param tableName Optional table name to filter indexes
 * @returns List of all indexes with their properties
 */
export async function listIndexes(tableName?: string) {
  try {
    const dbInfo = getDatabaseMetadata();
    const dbType = dbInfo.type;

    const query = getListIndexesQuery(tableName);

    const params: any[] = [];
    if (tableName) {
      params.push(tableName);
    }

    const results = await dbAll(query, params);
    const indexes = await processIndexResults(results, dbType);

    return formatSuccessResponse(indexes);
  } catch (error: any) {
    throw new Error(`Error listing indexes: ${error.message}`);
  }
}

/**
 * List indexes for a specific table
 * @param tableName Name of the table
 * @returns List of indexes for the specified table
 */
export async function listTableIndexes(tableName: string) {
  try {
    if (!tableName) {
      throw new Error("Table name is required");
    }

    return await listIndexes(tableName);
  } catch (error: any) {
    throw new Error(`Error listing table indexes: ${error.message}`);
  }
}

/**
 * Get detailed information about a specific index
 * @param indexName Name of the index
 * @param tableName Optional table name for disambiguation
 * @returns Detailed information about the index
 */
export async function describeIndex(indexName: string, tableName?: string) {
  try {
    if (!indexName) {
      throw new Error("Index name is required");
    }

    const dbInfo = getDatabaseMetadata();
    const dbType = dbInfo.type;

    const query = getDescribeIndexQuery(indexName, tableName);

    const params: any[] = [indexName];
    if (tableName) {
      params.push(tableName);
    }

    const results = await dbAll(query, params);

    if (results.length === 0) {
      throw new Error(
        `Index '${indexName}' not found${
          tableName ? ` in table '${tableName}'` : ""
        }`
      );
    }

    const indexDetails = await processIndexDetails(results, dbType, indexName);

    return formatSuccessResponse(indexDetails);
  } catch (error: any) {
    throw new Error(`Error describing index: ${error.message}`);
  }
}

/**
 * Process index results based on database type
 * @param results Raw query results
 * @param dbType Database type
 * @returns Processed index information
 */
async function processIndexResults(
  results: any[],
  dbType: string
): Promise<IndexInfo[]> {
  const indexMap = new Map<string, IndexInfo>();

  switch (dbType) {
    case "sqlite":
      for (const row of results) {
        const indexInfo: IndexInfo = {
          name: row.name,
          table_name: row.table_name,
          columns: [],
          unique: !!row.is_unique,
          type: "btree", // SQLite uses B-tree by default
        };

        // Get column information for SQLite index
        try {
          const columnQuery = `PRAGMA index_info(${row.name})`;
          const columnResults = await dbAll(columnQuery);
          indexInfo.columns = columnResults.map((col: any) => col.name);
        } catch (error) {
          // If PRAGMA fails, try to parse from SQL
          if (row.sql) {
            const match = row.sql.match(/\((.*?)\)/);
            if (match) {
              indexInfo.columns = match[1]
                .split(",")
                .map((col: string) => col.trim().replace(/["`]/g, ""));
            }
          }
        }

        indexMap.set(row.name, indexInfo);
      }
      break;

    case "postgresql":
      for (const row of results) {
        const indexInfo: IndexInfo = {
          name: row.name,
          table_name: row.table_name,
          columns: [],
          unique: !!row.is_unique,
          type: row.method || "btree",
          primary: !!row.is_primary,
        };

        // Extract columns from definition
        if (row.definition) {
          const match = row.definition.match(/\((.*?)\)/);
          if (match) {
            indexInfo.columns = match[1]
              .split(",")
              .map((col: string) => col.trim());
          }
        }

        indexMap.set(row.name, indexInfo);
      }
      break;

    case "mysql":
    case "sqlserver":
      // Group by index name and collect columns
      for (const row of results) {
        const indexName = row.name || row.index_name;
        const tableName = row.table_name;

        if (!indexMap.has(indexName)) {
          indexMap.set(indexName, {
            name: indexName,
            table_name: tableName,
            columns: [],
            unique: !!row.is_unique,
            type: row.type || "btree",
            primary: !!row.is_primary_key,
          });
        }

        const indexInfo = indexMap.get(indexName)!;
        if (row.column_name && !indexInfo.columns.includes(row.column_name)) {
          indexInfo.columns.push(row.column_name);
        }
      }
      break;
  }

  return Array.from(indexMap.values());
}

/**
 * Process detailed index information
 * @param results Raw query results
 * @param dbType Database type
 * @param indexName Index name
 * @returns Detailed index information
 */
async function processIndexDetails(
  results: any[],
  dbType: string,
  indexName: string
): Promise<any> {
  const firstRow = results[0];

  const details: any = {
    name: indexName,
    table_name: firstRow.table_name,
    columns: [],
    unique: false,
    type: "btree",
  };

  switch (dbType) {
    case "sqlite":
      details.unique = !!firstRow.is_unique;
      details.definition = firstRow.sql;

      // Get column information
      try {
        const columnQuery = `PRAGMA index_info(${indexName})`;
        const columnResults = await dbAll(columnQuery);
        details.columns = columnResults.map((col: any) => ({
          name: col.name,
          position: col.seqno,
        }));
      } catch (error) {
        details.columns = [];
      }
      break;

    case "postgresql":
      details.unique = !!firstRow.is_unique;
      details.primary = !!firstRow.is_primary;
      details.method = firstRow.method;
      details.definition = firstRow.full_definition || firstRow.definition;

      // Process columns with their types (key vs included)
      const pgKeyColumns = results
        .filter((row: any) => row.column_type === 'key')
        .map((row: any) => ({
          name: row.column_name,
          position: row.column_position,
          type: 'key'
        }));

      const pgIncludedColumns = results
        .filter((row: any) => row.column_type === 'included')
        .map((row: any) => ({
          name: row.column_name,
          position: row.column_position,
          type: 'included'
        }));

      details.columns = pgKeyColumns;
      if (pgIncludedColumns.length > 0) {
        details.included_columns = pgIncludedColumns;
      }
      break;

    case "mysql":
      details.unique = !!firstRow.is_unique;
      details.type = firstRow.type;
      details.comment = firstRow.comment;

      details.columns = results.map((row: any) => ({
        name: row.column_name,
        position: row.column_position,
        cardinality: row.CARDINALITY,
        sub_part: row.SUB_PART,
        nullable: row.NULLABLE,
      }));
      break;

    case "sqlserver":
      details.unique = !!firstRow.is_unique;
      details.primary = !!firstRow.is_primary_key;
      details.type = firstRow.type;
      details.fill_factor = firstRow.fill_factor;
      details.is_padded = !!firstRow.is_padded;
      details.is_disabled = !!firstRow.is_disabled;
      details.allow_row_locks = !!firstRow.allow_row_locks;
      details.allow_page_locks = !!firstRow.allow_page_locks;

      // Separate key columns from included columns
      const keyColumns = results
        .filter((row: any) => row.column_type === 'key')
        .map((row: any) => ({
          name: row.column_name,
          position: row.column_position,
          is_descending: !!row.is_descending_key,
          type: 'key'
        }));

      const includedColumns = results
        .filter((row: any) => row.column_type === 'included')
        .map((row: any) => ({
          name: row.column_name,
          position: row.column_position,
          is_descending: !!row.is_descending_key,
          type: 'included'
        }));

      details.columns = keyColumns;
      details.included_columns = includedColumns;
      break;
  }

  return details;
}
