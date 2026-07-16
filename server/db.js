import fs from 'node:fs';
import path from 'node:path';

class PreparedMock {
  constructor(sql, dbInstance) {
    this.sql = sql;
    this.db = dbInstance;
  }

  get(...args) {
    const normalizedSql = this.sql.trim().replace(/\s+/g, ' ');
    if (normalizedSql.includes('SELECT version FROM schema_version')) {
      return { version: this.db.data.schema_version };
    }
    if (normalizedSql.includes('SELECT json FROM documents WHERE key = ?')) {
      const key = args[0];
      const doc = this.db.data.documents[key];
      return doc ? { json: doc.json } : undefined;
    }
    return undefined;
  }

  run(...args) {
    const normalizedSql = this.sql.trim().replace(/\s+/g, ' ');
    const now = new Date().toISOString();

    if (normalizedSql.includes('INSERT INTO schema_version')) {
      this.db.data.schema_version = 0;
      this.db.save();
      return { changes: 1 };
    }
    if (normalizedSql.includes('UPDATE schema_version SET version = ?')) {
      this.db.data.schema_version = args[0];
      this.db.save();
      return { changes: 1 };
    }
    if (normalizedSql.includes('INSERT INTO documents')) {
      const key = args[0];
      const json = args[1];
      this.db.data.documents[key] = {
        key,
        json,
        updated_at: now
      };
      this.db.save();
      return { changes: 1 };
    }
    if (normalizedSql.includes('INSERT INTO events')) {
      const type = args[0];
      const payload = args[1];
      const newId = ++this.db.data.lastEventId;
      this.db.data.events.push({
        id: newId,
        ts: now,
        type,
        payload
      });
      this.db.save();
      return { changes: 1 };
    }
    return { changes: 0 };
  }

  all(...args) {
    const normalizedSql = this.sql.trim().replace(/\s+/g, ' ');

    if (normalizedSql.includes('SELECT key, json FROM documents')) {
      return Object.values(this.db.data.documents).map(d => ({ key: d.key, json: d.json }));
    }
    if (normalizedSql.includes('SELECT id, ts, type, payload FROM events ORDER BY id')) {
      return [...this.db.data.events].sort((a, b) => a.id - b.id);
    }
    if (normalizedSql.includes('SELECT id, ts, type, payload FROM events WHERE 1=1')) {
      let filtered = [...this.db.data.events];
      
      let argIndex = 0;
      if (normalizedSql.includes('AND type = ?')) {
        const typeVal = args[argIndex++];
        filtered = filtered.filter(e => e.type === typeVal);
      }
      if (normalizedSql.includes('AND ts >= ?')) {
        const fromVal = args[argIndex++];
        filtered = filtered.filter(e => e.ts >= fromVal);
      }
      if (normalizedSql.includes('AND ts <= ?')) {
        const toVal = args[argIndex++];
        filtered = filtered.filter(e => e.ts <= toVal);
      }
      
      filtered.sort((a, b) => b.id - a.id);
      
      if (argIndex < args.length) {
        const limit = args[argIndex];
        filtered = filtered.slice(0, limit);
      }
      
      return filtered;
    }
    return [];
  }
}

export default class Database {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.jsonPath = dbPath.endsWith('.db') ? dbPath.replace(/\.db$/, '.json') : dbPath + '.json';
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.jsonPath)) {
        const raw = fs.readFileSync(this.jsonPath, 'utf8');
        this.data = JSON.parse(raw);
      } else {
        this.data = {
          schema_version: 0,
          documents: {},
          events: [],
          lastEventId: 0
        };
        this.save();
      }
    } catch (e) {
      console.error('Error loading mock database:', e);
      this.data = {
        schema_version: 0,
        documents: {},
        events: [],
        lastEventId: 0
      };
    }
  }

  save() {
    try {
      const dir = path.dirname(this.jsonPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.jsonPath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (e) {
      console.error('Error saving mock database:', e);
    }
  }

  pragma(sql) {
    return [];
  }

  exec(sql) {
    return this;
  }

  prepare(sql) {
    return new PreparedMock(sql, this);
  }

  transaction(fn) {
    const wrapped = (...args) => {
      const result = fn(...args);
      this.save();
      return result;
    };
    wrapped.default = wrapped;
    return wrapped;
  }
}
