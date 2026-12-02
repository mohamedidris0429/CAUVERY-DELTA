#!/usr/bin/env node
/**
 * Cauvery Delta Mobility — OpenStreetMap Overpass GIS Importer
 * Fetches highways, named streets, villages, towns, bus stands, railway stations,
 * hospitals, and temples across Thanjavur, Tiruvarur, Nagapattinam, and Mayiladuthurai,
 * producing normalized JSON or SQL UPSERT statements for supabase/cauvery_delta_locations_extended.sql.
 *
 * Usage:
 *   node scripts/import_osm_cauvery_delta.mjs --district=Thanjavur --format=sql > scripts/thanjavur_osm.sql
 *   node scripts/import_osm_cauvery_delta.mjs --district=ALL --format=json > scripts/cauvery_osm.json
 */

const DISTRICTS = {
  Thanjavur: { south: 10.22, west: 78.75, north: 11.12, east: 79.55, ta: 'தஞ்சாவூர்' },
  Tiruvarur: { south: 10.35, west: 79.22, north: 11.02, east: 79.75, ta: 'திருவாரூர்' },
  Nagapattinam: { south: 10.25, west: 79.68, north: 10.90, east: 79.92, ta: 'நாகப்பட்டினம்' },
  Mayiladuthurai: { south: 10.92, west: 79.45, north: 11.42, east: 79.90, ta: 'மயிலாடுதுறை' },
};

function parseArgs() {
  const args = process.argv.slice(2);
  let district = 'Thanjavur';
  let format = 'json';
  for (const a of args) {
    if (a.startsWith('--district=')) district = a.split('=')[1];
    if (a.startsWith('--format=')) format = a.split('=')[1];
  }
  return { district, format };
}

function classifyElement(tags) {
  if (tags.highway) return { category: 'STREET', roadClass: tags.highway === 'primary' || tags.highway === 'trunk' ? 'MAIN_ROAD' : 'INTERNAL_STREET' };
  if (tags.place === 'town' || tags.place === 'city') return { category: 'TOWN', roadClass: 'MAIN_ROAD' };
  if (tags.place === 'village' || tags.place === 'hamlet') return { category: 'VILLAGE', roadClass: 'VILLAGE_ROAD' };
  if (tags.amenity === 'hospital' || tags.amenity === 'clinic') return { category: 'HOSPITAL', roadClass: 'MAIN_ROAD' };
  if (tags.amenity === 'college' || tags.amenity === 'university') return { category: 'COLLEGE', roadClass: 'MAIN_ROAD' };
  if (tags.amenity === 'place_of_worship') return { category: 'TEMPLE', roadClass: 'MAIN_ROAD' };
  if (tags.railway === 'station' || tags.amenity === 'bus_station') return { category: 'TRANSIT', roadClass: 'MAIN_ROAD' };
  return { category: 'LANDMARK', roadClass: 'MAIN_ROAD' };
}

function escapeSql(str) {
  return String(str).replace(/'/g, "''");
}

async function fetchDistrictOsm(districtName, bbox) {
  const bboxStr = `${bbox.south},${bbox.west},${bbox.north},${bbox.east}`;
  const query = `
[out:json][timeout:45];
(
  node["place"~"town|village|hamlet"]["name"](${bboxStr});
  node["amenity"~"bus_station|hospital|college|place_of_worship"]["name"](${bboxStr});
  node["railway"="station"]["name"](${bboxStr});
  way["highway"]["name"](${bboxStr});
);
out center 500;
`;

  const response = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: `data=${encodeURIComponent(query)}`,
  });

  if (!response.ok) {
    throw new Error(`Overpass API returned HTTP ${response.status} for ${districtName}`);
  }

  const data = await response.json();
  const seen = new Set();
  const rows = [];

  for (const el of data.elements || []) {
    const tags = el.tags || {};
    const nameEn = tags['name:en'] || tags.name;
    if (!nameEn) continue;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;

    const id = `osm-${districtName.toLowerCase()}-${el.type}-${el.id}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const { category, roadClass } = classifyElement(tags);
    rows.push({
      id,
      nameEn,
      nameTa: tags['name:ta'] || nameEn,
      category,
      district: districtName,
      taluk: tags['addr:subdistrict'] || districtName,
      block: tags['addr:block'] || districtName,
      panchayatOrWard: tags['addr:ward'] || tags['addr:village'] || districtName,
      locality: tags['addr:street'] || nameEn,
      pinCode: tags['addr:postcode'] || '613001',
      lat,
      lng,
      roadClass,
      source: 'OpenStreetMap Overpass',
    });
  }
  return rows;
}

async function main() {
  const { district, format } = parseArgs();
  const targets =
    district === 'ALL'
      ? Object.entries(DISTRICTS)
      : DISTRICTS[district]
        ? [[district, DISTRICTS[district]]]
        : [];

  if (targets.length === 0) {
    console.error('Invalid --district. Choose Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai, or ALL.');
    process.exit(1);
  }

  const allRows = [];
  for (const [name, bbox] of targets) {
    const rows = await fetchDistrictOsm(name, bbox);
    allRows.push(...rows);
  }

  if (format === 'sql') {
    for (const r of allRows) {
      console.log(
        `INSERT INTO public.cauvery_delta_locations (id, name_en, name_ta, category, district, taluk, block, panchayat_or_ward, locality, pin_code, lat, lng, road_class, source) VALUES ('${escapeSql(r.id)}', '${escapeSql(r.nameEn)}', '${escapeSql(r.nameTa)}', '${r.category}', '${r.district}', '${escapeSql(r.taluk)}', '${escapeSql(r.block)}', '${escapeSql(r.panchayatOrWard)}', '${escapeSql(r.locality)}', '${escapeSql(r.pinCode)}', ${r.lat}, ${r.lng}, '${r.roadClass}', '${escapeSql(r.source)}') ON CONFLICT (id) DO UPDATE SET name_en = EXCLUDED.name_en, name_ta = EXCLUDED.name_ta, lat = EXCLUDED.lat, lng = EXCLUDED.lng, updated_at = NOW();`
      );
    }
  } else {
    console.log(JSON.stringify({ count: allRows.length, locations: allRows }, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
