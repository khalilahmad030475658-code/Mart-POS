---
name: migration-safety
description: Reviews database migrations. Use for any change to SQLite or PostgreSQL schema.
---
Check: forward-only numbered SQL; runs inside a transaction; automatic backup before migrating
and restore on failure; tested on an empty AND a populated database (10,000 items, 2,000 bills);
no destructive change without a copy step; indexes created safely; schema version stored;
SQLite and PostgreSQL migrations consistent; rollback plan written.
Output a table: finding, file:line, severity, fix. Do not modify code.
