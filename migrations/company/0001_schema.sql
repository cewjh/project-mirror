CREATE TABLE marketing_monthly (
  source_id TEXT PRIMARY KEY, record_date TEXT NOT NULL, month TEXT NOT NULL, channel TEXT NOT NULL,
  spend_try INTEGER NOT NULL, leads INTEGER NOT NULL, attributed_sales INTEGER NOT NULL,
  attributed_revenue_try INTEGER NOT NULL
);

CREATE TABLE ads_daily (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, channel TEXT NOT NULL, platform TEXT NOT NULL,
  campaign_id TEXT NOT NULL, campaign_name TEXT NOT NULL, impressions INTEGER NOT NULL,
  clicks INTEGER NOT NULL, spend_try INTEGER NOT NULL, leads INTEGER NOT NULL
);

-- sales.csv joined with pipeline_monthly.csv on month and channel.
CREATE TABLE sales_monthly (
  source_id TEXT PRIMARY KEY, pipeline_source_id TEXT NOT NULL, record_date TEXT NOT NULL,
  month TEXT NOT NULL, channel TEXT NOT NULL, leads INTEGER NOT NULL,
  qualified_leads INTEGER NOT NULL, sales INTEGER NOT NULL, net_revenue_try INTEGER NOT NULL,
  refunds_try INTEGER NOT NULL, open_leads_start INTEGER NOT NULL, lost_leads INTEGER NOT NULL,
  open_leads_end INTEGER NOT NULL
);

CREATE TABLE sales_daily (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, channel TEXT NOT NULL, leads INTEGER NOT NULL,
  qualified_leads INTEGER NOT NULL, sales INTEGER NOT NULL
);

CREATE TABLE lost_reasons_monthly (
  source_id TEXT PRIMARY KEY, record_date TEXT NOT NULL, month TEXT NOT NULL,
  channel TEXT NOT NULL, reason TEXT NOT NULL, lost_leads INTEGER NOT NULL
);

CREATE TABLE call_notes (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, channel TEXT NOT NULL, outcome TEXT NOT NULL,
  note TEXT NOT NULL
);

CREATE TABLE operations_daily (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, incoming_leads INTEGER NOT NULL,
  daily_capacity INTEGER NOT NULL, contacted_leads INTEGER NOT NULL,
  waiting_leads_end INTEGER NOT NULL, leads_within_4h INTEGER NOT NULL,
  avg_first_response_hours REAL NOT NULL, active_agents INTEGER NOT NULL
);

CREATE TABLE product_monthly (
  source_id TEXT PRIMARY KEY, record_date TEXT NOT NULL, month TEXT NOT NULL,
  channel TEXT NOT NULL, new_customers INTEGER NOT NULL, activated_7d INTEGER NOT NULL,
  refunded_customers INTEGER NOT NULL, support_tickets INTEGER NOT NULL
);

CREATE TABLE product_daily (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, channel TEXT NOT NULL,
  new_customers INTEGER NOT NULL, activated_7d INTEGER NOT NULL,
  refunded_customers INTEGER NOT NULL, support_tickets INTEGER NOT NULL
);

CREATE TABLE system_daily (
  source_id TEXT PRIMARY KEY, date TEXT NOT NULL, uptime_pct REAL NOT NULL,
  avg_lead_sync_delay_min REAL NOT NULL, integration_errors INTEGER NOT NULL,
  avg_page_load_ms INTEGER NOT NULL, lost_lead_records INTEGER NOT NULL
);
