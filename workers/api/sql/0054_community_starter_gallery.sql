-- Starter community gallery. Safe to re-run: never overwrites existing community data.
ALTER TABLE communities ADD COLUMN cover_image_url TEXT NOT NULL DEFAULT '';

WITH seed(slug,name,description,category,cover_image_url) AS (
  VALUES
  ('rumah-renovasi-malaysia','Rumah & Renovasi Malaysia','Idea ubah suai, susun atur ruang, material, kos kerja dan pengalaman pemilik rumah di Malaysia.','Architecture','https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?w=1200&auto=format&fit=crop&q=82'),
  ('bina-rumah-atas-tanah-sendiri','Bina Rumah Atas Tanah Sendiri','Panduan pemilik tanah: perancangan, pelan, kontraktor, kelulusan, bajet dan proses pembinaan.','Architecture','https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=1200&auto=format&fit=crop&q=82'),
  ('archicad-bim-malaysia','Archicad & BIM Malaysia','Ruang perkongsian workflow Archicad, model 3D, dokumentasi, tips BIM dan sokongan pengguna.','Technology','https://images.unsplash.com/photo-1487958449943-2429e8be8625?w=1200&auto=format&fit=crop&q=82'),
  ('fotografi-malaysia','Fotografi Malaysia','Kongsi hasil foto, teknik kamera, suntingan, gear dan sesi photo walk komuniti.','Photography','https://images.unsplash.com/photo-1516035069371-29a1b244cc32?w=1200&auto=format&fit=crop&q=82'),
  ('muzik-santai-malaysia','Muzik Santai Malaysia','Tempat peminat muzik berkongsi lagu, artis, persembahan dan penemuan muzik baharu.','Music','https://images.unsplash.com/photo-1516280440614-37939bbacd81?w=1200&auto=format&fit=crop&q=82'),
  ('usahawan-malaysia','Usahawan & Bisnes Malaysia','Bina jaringan, kongsi pengalaman berniaga, pemasaran, produk tempatan dan peluang kolaborasi.','Business','https://images.unsplash.com/photo-1521737711867-e3b97375f902?w=1200&auto=format&fit=crop&q=82'),
  ('jalan-jalan-malaysia','Jalan-Jalan Malaysia','Destinasi menarik, itinerari, makanan tempatan, tip perjalanan dan foto percutian.','Travel','https://images.unsplash.com/photo-1501785888041-af3ef285b470?w=1200&auto=format&fit=crop&q=82'),
  ('teknologi-ai-malaysia','Teknologi & AI Malaysia','Bincang aplikasi teknologi, AI, coding, automasi, keselamatan digital dan projek komuniti.','Technology','https://images.unsplash.com/photo-1518770660439-4636190af475?w=1200&auto=format&fit=crop&q=82'),
  ('sembang-kelantan','Sembang Kelantan','Komuniti santai untuk berkongsi tempat menarik, makanan, aktiviti dan cerita sekitar Kelantan.','Lifestyle','https://images.unsplash.com/photo-1519608487953-e999c86e7455?w=1200&auto=format&fit=crop&q=82'),
  ('foodies-malaysia','Foodies Malaysia','Cari port makan, kongsi review jujur, resipi, makanan negeri dan tempat makan baharu.','Lifestyle','https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=1200&auto=format&fit=crop&q=82')
)
INSERT INTO communities (id,owner_id,name,slug,description,category,visibility,created_at,updated_at,cover_image_url)
SELECT 'seed-'||s.slug,u.id,s.name,s.slug,s.description,s.category,'public',
       strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'),s.cover_image_url
FROM seed s JOIN users u ON lower(u.username)='gomogie' AND u.status='active'
WHERE NOT EXISTS (SELECT 1 FROM communities c WHERE c.slug=s.slug);

-- Existing seeded communities are only enrolled under their actual owner account.
INSERT INTO community_members (community_id,user_id,membership_role,status,joined_at)
SELECT c.id,c.owner_id,'owner','active',c.created_at
FROM communities c
WHERE c.slug IN (
  'rumah-renovasi-malaysia','bina-rumah-atas-tanah-sendiri','archicad-bim-malaysia',
  'fotografi-malaysia','muzik-santai-malaysia','usahawan-malaysia','jalan-jalan-malaysia',
  'teknologi-ai-malaysia','sembang-kelantan','foodies-malaysia'
)
ON CONFLICT(community_id,user_id) DO NOTHING;

-- Give every starter space a concise, useful baseline code of conduct.
INSERT INTO community_rules (id,community_id,title,body,position,created_at)
SELECT 'seed-rule-'||c.slug||'-1',c.id,'Be respectful','Hormati ahli lain. Elakkan gangguan, penghinaan dan serangan peribadi.',1,c.created_at
FROM communities c
WHERE c.slug IN (
  'rumah-renovasi-malaysia','bina-rumah-atas-tanah-sendiri','archicad-bim-malaysia',
  'fotografi-malaysia','muzik-santai-malaysia','usahawan-malaysia','jalan-jalan-malaysia',
  'teknologi-ai-malaysia','sembang-kelantan','foodies-malaysia'
)
AND NOT EXISTS (SELECT 1 FROM community_rules r WHERE r.id='seed-rule-'||c.slug||'-1');

INSERT INTO community_rules (id,community_id,title,body,position,created_at)
SELECT 'seed-rule-'||c.slug||'-2',c.id,'Share responsibly','Pastikan maklumat, gambar dan pautan yang dikongsi relevan. Dapatkan izin sebelum berkongsi kandungan milik orang lain.',2,c.created_at
FROM communities c
WHERE c.slug IN (
  'rumah-renovasi-malaysia','bina-rumah-atas-tanah-sendiri','archicad-bim-malaysia',
  'fotografi-malaysia','muzik-santai-malaysia','usahawan-malaysia','jalan-jalan-malaysia',
  'teknologi-ai-malaysia','sembang-kelantan','foodies-malaysia'
)
AND NOT EXISTS (SELECT 1 FROM community_rules r WHERE r.id='seed-rule-'||c.slug||'-2');
