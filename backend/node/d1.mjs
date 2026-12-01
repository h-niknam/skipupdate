// Cloudflare D1's API (the part the server uses) on a plain SQLite file, with Node's built-in node:sqlite.
// prepare(sql).bind(...).first() / .all() / .run(), batch([...]) in one transaction, and migrations the way
// `wrangler d1 migrations apply` keeps them (the d1_migrations table), so a database can move between the two.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** D1 takes numbers, strings, booleans, null and bytes; SQLite has no booleans. */
function sqlValue(value) {
  if (value === undefined) throw new TypeError("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return value;
}

// node:sqlite makes rows without a prototype; D1's are plain objects.
const plain = (row) => (row ? { ...row } : row);

class Statement {
  constructor(database, sql, params = []) {
    this.database = database;
    this.sql = sql;
    this.params = params;
  }

  bind(...values) {
    return new Statement(this.database, this.sql, values.map(sqlValue));
  }

  /** Runs the statement: its rows (for statements that return any) and D1's meta. */
  execute() {
    const db = this.database.db;
    const statement = db.prepare(this.sql);
    const started = performance.now();
    let results = [];
    let changes = 0;
    let lastRowId = 0;
    if (statement.columns().length) {
      results = statement.all(...this.params).map(plain);
      changes = Number(db.prepare("SELECT changes() AS n").get().n);
    } else {
      const info = statement.run(...this.params);
      changes = Number(info.changes);
      lastRowId = Number(info.lastInsertRowid);
    }
    const meta = { duration: performance.now() - started, changes, last_row_id: lastRowId, changed_db: changes > 0, size_after: this.database.size() };
    return { success: true, results, meta };
  }

  async first(column) {
    const row = plain(this.database.db.prepare(this.sql).get(...this.params));
    if (!row) return null;
    return column === undefined ? row : (row[column] ?? null);
  }

  async all() {
    return this.execute();
  }

  async run() {
    return this.execute();
  }

  async raw(options = {}) {
    const statement = this.database.db.prepare(this.sql);
    const rows = statement.all(...this.params);
    const names = statement.columns().map((c) => c.name);
    const values = rows.map((row) => names.map((name) => row[name]));
    return options.columnNames ? [names, ...values] : values;
  }
}

export class Database {
  /** @param {string} file the SQLite file (made if it isn't there) */
  constructor(file) {
    this.db = new DatabaseSync(file);
    // D1 checks foreign keys (the ON DELETE CASCADE rules depend on it). WAL: readers don't wait for a writer, and a
    // crash can't leave half a write behind.
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  }

  prepare(sql) {
    return new Statement(this, sql);
  }

  /** All or nothing, like D1. */
  async batch(statements) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((statement) => statement.execute());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async exec(sql) {
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }

  /** The file's size in bytes (D1's meta.size_after). */
  size() {
    const { pages, size } = this.db.prepare("SELECT page_count AS pages, page_size AS size FROM pragma_page_count(), pragma_page_size()").get();
    return Number(pages) * Number(size);
  }

  /** Applies the migrations that aren't applied yet, in order, each in its own transaction. Returns their names. */
  migrate(folder) {
    this.db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
    )`);
    const done = new Set(this.db.prepare("SELECT name FROM d1_migrations").all().map((row) => row.name));
    const applied = [];
    for (const name of readdirSync(folder).filter((file) => file.endsWith(".sql")).sort()) {
      if (done.has(name)) continue;
      this.db.exec("BEGIN IMMEDIATE");
      try {
        this.db.exec(readFileSync(join(folder, name), "utf8"));
        this.db.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(name);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw new Error(`Migration ${name} failed: ${error.message}`);
      }
      applied.push(name);
    }
    return applied;
  }
}
