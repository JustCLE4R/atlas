import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS monitor_states (
        monitor_id TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        consecutive_successes INTEGER NOT NULL DEFAULT 0,
        last_checked_at INTEGER,
        last_changed_at INTEGER,
        last_heartbeat_at INTEGER,
        last_latency_ms INTEGER,
        last_error TEXT,
        last_alert_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS state_spans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        monitor_id TEXT NOT NULL,
        state TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_state_spans_monitor_start
        ON state_spans (monitor_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_state_spans_monitor_end
        ON state_spans (monitor_id, ended_at);

      CREATE TABLE IF NOT EXISTS check_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        monitor_id TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        state TEXT NOT NULL,
        status_code INTEGER,
        latency_ms INTEGER,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_check_results_monitor_time
        ON check_results (monitor_id, checked_at);
      CREATE INDEX IF NOT EXISTS idx_check_results_time
        ON check_results (checked_at);

      CREATE TABLE IF NOT EXISTS incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        monitor_id TEXT NOT NULL,
        monitor_name TEXT NOT NULL,
        monitor_group TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        initial_error TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incidents_monitor_start
        ON incidents (monitor_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_incidents_start
        ON incidents (started_at);

      CREATE TABLE IF NOT EXISTS daily_rollups (
        monitor_id TEXT NOT NULL,
        date TEXT NOT NULL,
        state TEXT NOT NULL,
        uptime_pct REAL,
        checks INTEGER NOT NULL DEFAULT 0,
        failures INTEGER NOT NULL DEFAULT 0,
        incidents INTEGER NOT NULL DEFAULT 0,
        avg_latency_ms REAL,
        p95_latency_ms REAL,
        PRIMARY KEY (monitor_id, date)
      );
      CREATE INDEX IF NOT EXISTS idx_daily_rollups_date
        ON daily_rollups (date);
    `,
  },
  {
    version: 2,
    name: 'monitor_states_consecutive_degraded',
    // Existing rows start at 0, which is the correct "no degraded streak" value.
    sql: `
      ALTER TABLE monitor_states
        ADD COLUMN consecutive_degraded INTEGER NOT NULL DEFAULT 0;
    `,
  },
];

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[];
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        Date.now(),
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
