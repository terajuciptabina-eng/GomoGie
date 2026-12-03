-- Translate the curated starter community gallery into GomoGie's English default UI.
-- Existing community IDs, membership and user-created content remain unchanged.
UPDATE communities SET name='Home Renovation Malaysia',
  description='Ideas for home improvements, room layouts, materials, project costs and homeowner experiences.'
WHERE slug='rumah-renovasi-malaysia';

UPDATE communities SET name='Build Your Own Home Malaysia',
  description='A practical space for landowners to discuss planning, drawings, contractors, approvals, budgets and construction.'
WHERE slug='bina-rumah-atas-tanah-sendiri';

UPDATE communities SET name='Archicad & BIM Malaysia',
  description='Share Archicad workflows, 3D modelling, documentation, BIM tips and peer support.'
WHERE slug='archicad-bim-malaysia';

UPDATE communities SET name='Photography Malaysia',
  description='Share photographs, camera techniques, editing, equipment and community photo walks.'
WHERE slug='fotografi-malaysia';

UPDATE communities SET name='Music Lounge Malaysia',
  description='Discover and discuss music, artists, live performances and new sounds.'
WHERE slug='muzik-santai-malaysia';

UPDATE communities SET name='Malaysian Entrepreneurs & Business',
  description='Build connections and share business experience, marketing ideas, local products and collaboration opportunities.'
WHERE slug='usahawan-malaysia';

UPDATE communities SET name='Explore Malaysia',
  description='Discover destinations, itineraries, local food, travel tips and trip photography.'
WHERE slug='jalan-jalan-malaysia';

UPDATE communities SET name='Technology & AI Malaysia',
  description='Discuss technology, artificial intelligence, coding, automation, digital safety and community projects.'
WHERE slug='teknologi-ai-malaysia';

UPDATE communities SET name='Kelantan Community',
  description='A friendly space to share local places, food, activities and stories from Kelantan.'
WHERE slug='sembang-kelantan';

UPDATE communities SET name='Malaysia Foodies',
  description='Find places to eat, share honest reviews, recipes, regional dishes and new food discoveries.'
WHERE slug='foodies-malaysia';

UPDATE community_rules
SET title='Be respectful',
    body='Treat every member with respect. Harassment, insults and personal attacks are not allowed.'
WHERE id IN (
  'seed-rule-rumah-renovasi-malaysia-1','seed-rule-bina-rumah-atas-tanah-sendiri-1',
  'seed-rule-archicad-bim-malaysia-1','seed-rule-fotografi-malaysia-1',
  'seed-rule-muzik-santai-malaysia-1','seed-rule-usahawan-malaysia-1',
  'seed-rule-jalan-jalan-malaysia-1','seed-rule-teknologi-ai-malaysia-1',
  'seed-rule-sembang-kelantan-1','seed-rule-foodies-malaysia-1'
);

UPDATE community_rules
SET title='Share responsibly',
    body='Keep shared information, images and links relevant. Get permission before sharing content owned by someone else.'
WHERE id IN (
  'seed-rule-rumah-renovasi-malaysia-2','seed-rule-bina-rumah-atas-tanah-sendiri-2',
  'seed-rule-archicad-bim-malaysia-2','seed-rule-fotografi-malaysia-2',
  'seed-rule-muzik-santai-malaysia-2','seed-rule-usahawan-malaysia-2',
  'seed-rule-jalan-jalan-malaysia-2','seed-rule-teknologi-ai-malaysia-2',
  'seed-rule-sembang-kelantan-2','seed-rule-foodies-malaysia-2'
);
