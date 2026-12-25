CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL);
INSERT INTO users (id, name, role) VALUES
  ('yonetim', 'Üst yönetim', 'top_management'),
  ('finans', 'Finans', 'finance'),
  ('calisan', 'Departman çalışanı', 'department_employee');

CREATE TABLE settings (key TEXT PRIMARY KEY, value REAL NOT NULL);
INSERT INTO settings (key, value) VALUES
  ('daily_question_limit', 20),
  ('max_active_runs', 2),
  ('gemini_daily_budget_usd', 1),
  ('gemma_daily_neurons', 8000);

CREATE TABLE usage_daily (
  day TEXT NOT NULL, user_id TEXT NOT NULL, questions INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0, neurons REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id)
);

CREATE TABLE active_runs (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, started_at TEXT NOT NULL);
