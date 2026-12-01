-- Adds the (product_id, week_start) index to a database created before sql/schema.sql had it.
-- init_db and the loader do not add indexes to existing tables. Run once:
--   mysql -u shelf -p shelfwatch < sql/add_index_pbw_product_week.sql
-- A second run stops with "Duplicate key name" (error 1061) and changes nothing.
USE shelfwatch;
CREATE INDEX idx_pbw_product_week ON policy_backtest_weekly (product_id, week_start);
