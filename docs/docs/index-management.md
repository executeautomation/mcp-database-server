# Index Management Guide

Database indexes are crucial for query performance optimization. The MCP Database Server provides comprehensive tools to analyze, inspect, and understand your database indexes across all supported database types (SQLite, PostgreSQL, MySQL, and SQL Server).

## Overview

Index management tools help you:
- **Identify existing indexes** across your database
- **Analyze table-specific indexes** for optimization opportunities
- **Get detailed index information** including columns, uniqueness, and type
- **Optimize query performance** by understanding index usage

## Available Index Tools

### list_indexes
Lists all indexes in the database with basic information.

**Parameters:** None

**Example Usage:**
```
Show me all indexes in the database
```

**Sample Output:**
```json
{
  "success": true,
  "data": [
    {
      "name": "idx_users_email",
      "table_name": "users",
      "columns": ["email"],
      "unique": true,
      "type": "btree"
    },
    {
      "name": "idx_orders_customer_id",
      "table_name": "orders", 
      "columns": ["customer_id"],
      "unique": false,
      "type": "btree"
    }
  ]
}
```

### list_table_indexes
Lists all indexes for a specific table.

**Parameters:**
- `table_name` (required): Name of the table to analyze

**Example Usage:**
```
What indexes exist on the users table?
```

**Sample Output:**
```json
{
  "success": true,
  "data": [
    {
      "name": "PRIMARY",
      "table_name": "users",
      "columns": ["id"],
      "unique": true,
      "type": "btree",
      "primary": true
    },
    {
      "name": "idx_users_email",
      "table_name": "users",
      "columns": ["email"],
      "unique": true,
      "type": "btree"
    }
  ]
}
```

### describe_index
Provides detailed information about a specific index.

**Parameters:**
- `index_name` (required): Name of the index to describe
- `table_name` (optional): Table name for disambiguation

**Example Usage:**
```
Give me detailed information about the idx_users_email index
```

**Sample Output:**
```json
{
  "success": true,
  "data": {
    "name": "idx_users_email",
    "table_name": "users",
    "unique": true,
    "type": "btree",
    "columns": [
      {
        "name": "email",
        "position": 1,
        "is_descending": false,
        "type": "key"
      }
    ],
    "definition": "CREATE UNIQUE INDEX idx_users_email ON users (email)"
  }
}
```

## Common Use Cases

### Performance Analysis
```
List all indexes and identify which tables might need optimization
```

### Index Audit
```
Show me all unique indexes in the database to understand data constraints
```

### Query Optimization
```
What indexes are available on the orders table for the customer_id column?
```

### Schema Documentation
```
Describe the primary key index on the products table
```

## Database-Specific Features

### SQLite
- Supports basic index information and PRAGMA index_info
- Automatically excludes system indexes (sqlite_*)

### PostgreSQL
- Provides index method information (btree, hash, gin, gist)
- Includes partial index conditions when available
- Shows primary key and unique constraint details

### MySQL
- Displays index types (BTREE, HASH, FULLTEXT)
- Shows column positions in composite indexes
- Includes key length information

### SQL Server
- Provides clustered vs non-clustered index information
- Shows included columns for covering indexes
- Displays index usage statistics when available

## Best Practices

1. **Regular Index Review**: Use `list_indexes` periodically to audit your database indexes

2. **Table-Specific Analysis**: Use `list_table_indexes` when optimizing queries for specific tables

3. **Detailed Investigation**: Use `describe_index` to understand complex composite indexes

4. **Performance Monitoring**: Combine index information with query analysis to identify optimization opportunities

5. **Cross-Database Compatibility**: Index tools work consistently across all supported database types

## Troubleshooting

### Common Issues

**Index Not Found**
- Verify the index name spelling
- Check if the index exists using `list_indexes`
- Ensure you have proper database permissions

**Empty Results**
- Confirm the table exists using `list_tables`
- Check if the table has any indexes defined
- Verify database connection is active

**Permission Errors**
- Ensure your database user has SELECT permissions on system tables
- Check database-specific permission requirements for metadata access