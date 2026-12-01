-- Add official developer, engineering, platform and framework update feeds to Pulse.
-- The existing per-source diagnostics table records status and last successful fetch.
INSERT OR IGNORE INTO gomogie_news_sources (id,name,feed_url,language,active,created_at) VALUES
('cloudflare-developers','Cloudflare Developers','https://blog.cloudflare.com/rss/','en',1,CURRENT_TIMESTAMP),
('cloudflare-changelog','Cloudflare Changelog','https://developers.cloudflare.com/changelog/rss/developer-platform.xml','en',1,CURRENT_TIMESTAMP),
('github-blog','GitHub Blog','https://github.blog/feed/','en',1,CURRENT_TIMESTAMP),
('github-changelog','GitHub Changelog','https://github.blog/changelog/feed/','en',1,CURRENT_TIMESTAMP),
('google-developers','Google Developers','https://developers.googleblog.com/feeds/posts/default/','en',1,CURRENT_TIMESTAMP),
('microsoft-devblogs','Microsoft Developer Blogs','https://devblogs.microsoft.com/feed/','en',1,CURRENT_TIMESTAMP),
('apple-developer-news','Apple Developer News','https://developer.apple.com/news/rss/news.rss','en',1,CURRENT_TIMESTAMP),
('mozilla-hacks','Mozilla Hacks','https://hacks.mozilla.org/feed/','en',1,CURRENT_TIMESTAMP),
('react-blog','React Blog','https://react.dev/rss.xml','en',1,CURRENT_TIMESTAMP),
('rust-blog','Rust Blog','https://blog.rust-lang.org/feed.xml','en',1,CURRENT_TIMESTAMP),
('python-blog','Python Blog','https://blog.python.org/feeds/posts/default','en',1,CURRENT_TIMESTAMP),
('nodejs-blog','Node.js Blog','https://nodejs.org/en/feed/blog.xml','en',1,CURRENT_TIMESTAMP),
('meta-engineering','Meta Engineering','https://engineering.fb.com/feed/','en',1,CURRENT_TIMESTAMP),
('openai-engineering','OpenAI Engineering','https://openai.com/news/engineering/rss.xml','en',1,CURRENT_TIMESTAMP),
('stripe-engineering','Stripe Developer Blog','https://stripe.dev/blog/feed','en',1,CURRENT_TIMESTAMP);
