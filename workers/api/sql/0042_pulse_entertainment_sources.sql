-- Add dedicated entertainment publishers to Pulse.
-- Source status is tracked by gomogie_news_source_runs.
INSERT OR IGNORE INTO gomogie_news_sources (id,name,feed_url,language,active,created_at) VALUES
('mediahiburan-entertainment','Media Hiburan','https://www.mediahiburan.my/feed','ms',1,CURRENT_TIMESTAMP),
('soompi-entertainment','Soompi','https://www.soompi.com/feed/','en',1,CURRENT_TIMESTAMP),
('koreaboo-entertainment','Koreaboo','https://www.koreaboo.com/feed/','en',1,CURRENT_TIMESTAMP),
('variety-entertainment','Variety','https://variety.com/feed/','en',1,CURRENT_TIMESTAMP);

UPDATE gomogie_news_sources SET name='Media Hiburan',feed_url='https://www.mediahiburan.my/feed',language='ms',active=1 WHERE id='mediahiburan-entertainment';
UPDATE gomogie_news_sources SET name='Soompi',feed_url='https://www.soompi.com/feed/',language='en',active=1 WHERE id='soompi-entertainment';
UPDATE gomogie_news_sources SET name='Koreaboo',feed_url='https://www.koreaboo.com/feed/',language='en',active=1 WHERE id='koreaboo-entertainment';
UPDATE gomogie_news_sources SET name='Variety',feed_url='https://variety.com/feed/',language='en',active=1 WHERE id='variety-entertainment';
