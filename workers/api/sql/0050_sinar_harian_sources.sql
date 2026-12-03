-- Add official Sinar Harian feeds to GomoGie discovery.
-- Pulse receives article headlines; Watch receives videos from the verified official YouTube channel.
INSERT OR IGNORE INTO gomogie_news_sources (id,name,feed_url,language,active,created_at) VALUES
('sinarharian-latest','Sinar Harian','https://premium.sinarharian.com.my/rssFeed/14','ms',1,CURRENT_TIMESTAMP),
('sinarharian-video','Sinar Harian','https://www.youtube.com/feeds/videos.xml?channel_id=UCY4WxCgJjIJghSQifLSs3yg','ms',1,CURRENT_TIMESTAMP);
