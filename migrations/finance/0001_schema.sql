CREATE TABLE cash_ledger (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL, direction TEXT NOT NULL,
  amount_try INTEGER NOT NULL, balance_after_try INTEGER NOT NULL
);

CREATE TABLE finance_facts (
  metric TEXT NOT NULL, month TEXT NOT NULL, value REAL NOT NULL,
  PRIMARY KEY (metric, month)
);
