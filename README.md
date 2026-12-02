# Cauvery Delta Mobility

Two-wheeler ride-hailing platform built strictly for the **Core Cauvery Delta** region of Tamil Nadu, India (**Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai**).

## Strict Platform Rules
- **Two Service Categories Only**: `MEN'S RIDES` (`MENS_RIDES`) and `WOMEN'S RIDES – WOMEN SAFETY PLUS` (`WOMEN_SAFETY_PLUS`).
- **Two Vehicle Categories Only**: `GEAR_BIKE` and `SCOOTY`. No cars, autos, or four-wheelers.
- **Women Safety Plus Enforcement**: Enforced in Firestore Security Rules (`firestore.rules`) and atomic transactions (`runTransaction`). Only Captains with admin-approved `verificationStatus == 'APPROVED'`, `genderVerified == 'FEMALE'`, and `womenSafetyPlusVerified == true` can view/broadcast or accept Women Safety Plus rides.
- **Honest GPS & Road Routing**: Device GPS via `navigator.geolocation` (no simulated GPS fixes). Distance and duration are calculated via Google Maps Platform `Route.computeRoutes()` on the road network, never straight-line distance.

## Local Development Setup
1. Install dependencies: `npm install`
2. Configure environment variables (see `.env.example`):
   - `GEMINI_API_KEY` (server-side Gemini Maps Grounding, Search Grounding, High-Thinking Ops, Deep Research)
   - `VITE_GOOGLE_MAPS_API_KEY` (client-side Google Maps Platform JS SDK)
3. Start development server on port `3000`: `npm run dev`
4. Build production bundle: `npm run build`
5. Run production server: `npm start`

## OpenStreetMap + PostGIS Portability
- Portable PostGIS schema & nearest-location SQL helper: `supabase/cauvery_delta_locations_extended.sql`
- OpenStreetMap Overpass bulk importer for all 4 Cauvery Delta districts:
  ```bash
  node scripts/import_osm_cauvery_delta.mjs --district=Thanjavur --format=sql
  ```

## Firebase Firestore Rules
- Rules and schema blueprint live in `firestore.rules` and `firebase-blueprint.json`.
- Validate rules with ESLint: `npx eslint firestore.rules`
