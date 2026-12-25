-- 1 USD was about ten budget questions; a busy demo day then fell back to a weaker model.
-- The hard limit is the prepaid balance at Google, which is not topped up automatically.
UPDATE settings SET value = 10 WHERE key = 'gemini_daily_budget_usd';
