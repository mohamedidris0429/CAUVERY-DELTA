import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  findNearestDeltaLocation,
  getCauveryCoverageReport,
  isWithinCauveryDelta,
  searchCauveryLocations,
} from './src/data/cauveryDeltaLocations.ts';
import {
  calculateFareBreakdown,
  DEFAULT_FARE_SETTINGS,
  getFareConfigKey,
} from './src/lib/fareEngine.ts';
import type { CauveryDistrict, ServiceType, VehicleType } from './src/types/mobility.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getGenAIClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractInteractionText(interaction: unknown): string {
  const obj = interaction as {
    outputs?: Array<{ type?: string; text?: string }>;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; text?: string }>;
    }>;
  };
  let text = '';
  if (Array.isArray(obj.steps)) {
    for (const step of obj.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item.type === 'text' && typeof item.text === 'string') {
            text += item.text;
          }
        }
      }
    }
  }
  if (!text && Array.isArray(obj.outputs)) {
    for (const out of obj.outputs) {
      if (out.type === 'text' && typeof out.text === 'string') {
        text += out.text;
      }
    }
  }
  return text;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // --- Health & GIS Endpoints ---
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'cauvery-delta-mobility',
      region: 'Core Cauvery Delta (Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai)',
      geminiConfigured: Boolean(getGenAIClient()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/locations/search', (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const districtParam = typeof req.query.district === 'string' ? req.query.district : 'ALL';
    const validDistricts = ['ALL', 'Thanjavur', 'Tiruvarur', 'Nagapattinam', 'Mayiladuthurai'];
    const districtFilter = validDistricts.includes(districtParam)
      ? (districtParam as CauveryDistrict | 'ALL')
      : 'ALL';

    const results = searchCauveryLocations(q, districtFilter).slice(0, 40);
    res.json({
      query: q,
      district: districtFilter,
      count: results.length,
      results,
    });
  });

  app.get('/api/locations/reverse', (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid numeric lat and lng query parameters are required.' });
      return;
    }
    const nearest = findNearestDeltaLocation(lat, lng);
    const withinDelta = isWithinCauveryDelta(lat, lng);
    res.json({
      lat,
      lng,
      withinCoreCauveryDelta: withinDelta,
      nearest: nearest.location,
      distanceMeters: nearest.distanceMeters,
    });
  });

  app.get('/api/locations/coverage', (_req: Request, res: Response) => {
    res.json(getCauveryCoverageReport());
  });

  app.post('/api/fare/estimate', (req: Request, res: Response) => {
    const body = req.body as {
      serviceType?: string;
      vehicleType?: string;
      distanceMeters?: number;
      durationSeconds?: number;
    };
    const serviceType = body.serviceType as ServiceType;
    const vehicleType = body.vehicleType as VehicleType;
    if (
      (serviceType !== 'MENS_RIDES' && serviceType !== 'WOMEN_SAFETY_PLUS') ||
      (vehicleType !== 'GEAR_BIKE' && vehicleType !== 'SCOOTY')
    ) {
      res.status(400).json({
        error:
          'Strict service & vehicle constraint: serviceType must be MENS_RIDES or WOMEN_SAFETY_PLUS and vehicleType must be GEAR_BIKE or SCOOTY.',
      });
      return;
    }
    const distanceMeters = Number(body.distanceMeters);
    const durationSeconds = Number(body.durationSeconds);
    if (!Number.isFinite(distanceMeters) || distanceMeters <= 0 || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      res.status(400).json({ error: 'Valid positive road distanceMeters and durationSeconds are required.' });
      return;
    }
    const key = getFareConfigKey(serviceType, vehicleType);
    const config = DEFAULT_FARE_SETTINGS.find((s) => s.id === key) ?? DEFAULT_FARE_SETTINGS[0];
    const breakdown = calculateFareBreakdown(distanceMeters, durationSeconds, config);
    res.json({ config, breakdown });
  });

  // --- Gemini AI Endpoints (Server-Side Only) ---

  // 1. Maps Grounding (Local Hubs, Hospitals, Police Stations, Safe Stops in Cauvery Delta)
  app.post('/api/ai/maps-grounding', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server. Set it in Secrets to enable Maps Grounding.',
      });
      return;
    }
    const body = req.body as { query?: string; lat?: number; lng?: number; language?: 'en' | 'ta' };
    const userQuery = typeof body.query === 'string' ? body.query.trim() : '';
    if (!userQuery || userQuery.length > 400) {
      res.status(400).json({ error: 'Provide a valid search prompt (1-400 characters).' });
      return;
    }

    const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : 10.7867;
    const lng = typeof body.lng === 'number' && Number.isFinite(body.lng) ? body.lng : 79.1378;
    const langInstruction =
      body.language === 'ta'
        ? 'Respond clearly in Tamil with English place names in brackets.'
        : 'Respond concisely in English with Tamil locality names where helpful.';

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Core Cauvery Delta (Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai) two-wheeler mobility context. ${langInstruction}\nUser query: ${userQuery}`,
        config: {
          tools: [{ googleMaps: {} }],
          toolConfig: {
            retrievalConfig: {
              latLng: {
                latitude: lat,
                longitude: lng,
              },
            },
          },
        },
      });

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const places = chunks
        .filter((c) => c.maps?.uri)
        .map((c) => ({
          title: c.maps?.title || 'Place on Google Maps',
          uri: c.maps?.uri || '',
          placeId: c.maps?.placeId || null,
        }));

      res.json({
        text: response.text ?? '',
        places,
        widgetContextToken: response.candidates?.[0]?.groundingMetadata?.googleMapsWidgetContextToken ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Maps grounding failed.';
      res.status(502).json({ error: msg });
    }
  });

  // 2. Search Grounding (Regional Transit/Weather/Road Advisories in Cauvery Delta)
  app.post('/api/ai/search-grounding', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }
    const body = req.body as { query?: string; district?: string };
    const userQuery = typeof body.query === 'string' ? body.query.trim() : '';
    if (!userQuery || userQuery.length > 400) {
      res.status(400).json({ error: 'Provide a valid query (1-400 characters).' });
      return;
    }

    try {
      const district = typeof body.district === 'string' ? body.district : 'Cauvery Delta';
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Region: ${district}, Tamil Nadu (Core Cauvery Delta). Provide accurate, verified local commuter/weather/safety/festival crowd guidance based on live search:\n${userQuery}`,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources = chunks
        .filter((c) => c.web?.uri)
        .map((c) => ({
          title: c.web?.title || c.web?.uri || 'Source',
          uri: c.web?.uri || '',
        }));

      res.json({
        text: response.text ?? '',
        sources,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Search grounding failed.';
      res.status(502).json({ error: msg });
    }
  });

  // 3. High-Thinking Operations & Women Safety Plus Advisory (Admin Ops)
  app.post('/api/ai/ops-thinking', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured on the server.',
      });
      return;
    }
    const body = req.body as { prompt?: string; metricsSummary?: Record<string, unknown> };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 1000) {
      res.status(400).json({ error: 'Provide an operations prompt (1-1000 characters).' });
      return;
    }

    try {
      const contextStr = body.metricsSummary ? JSON.stringify(body.metricsSummary) : '{}';
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are an operations & women-safety planning analyst for Cauvery Delta Mobility (strictly two-wheelers: GEAR_BIKE & SCOOTY; strictly two services: MENS_RIDES & WOMEN_SAFETY_PLUS across Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai).\nCurrent live platform metrics snapshot (never invent missing metrics): ${contextStr}\n\nTask: ${prompt}`,
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.HIGH,
          },
        },
      });

      res.json({
        text: response.text ?? '',
        model: 'gemini-4-hydrogen',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'High-thinking operations analysis failed.';
      res.status(502).json({ error: msg });
    }
  });

  // 4. Deep Research Interaction (Regional Rural Corridor Research)
  app.post('/api/ai/deep-research', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const body = req.body as { topic?: string };
    const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
    if (!topic || topic.length > 500) {
      res.status(400).json({ error: 'Provide a research topic (1-500 characters).' });
      return;
    }

    try {
      const interaction = await ai.interactions.create({
        input: `Research two-wheeler rural & temple-town commuter mobility, last-mile transit demand, and women commuter safety corridors in the Core Cauvery Delta (Thanjavur, Tiruvarur, Nagapattinam, Mayiladuthurai, Tamil Nadu): ${topic}`,
        agent: 'deep-research-preview-04-2026',
        background: true,
      });
      res.json({
        interactionId: interaction.id,
        status: interaction.status,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Deep Research requires a billing-enabled Gemini API key.';
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/ai/deep-research/:id', async (req: Request, res: Response) => {
    const ai = getGenAIClient();
    if (!ai) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }
    const interactionId = req.params.id;
    if (!interactionId) {
      res.status(400).json({ error: 'Interaction ID is required.' });
      return;
    }
    try {
      const result = await ai.interactions.get(interactionId);
      const reportText = result.status === 'completed' ? extractInteractionText(result) : '';
      res.json({
        interactionId: result.id,
        status: result.status,
        reportText,
        error: (result as { error?: unknown }).error ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to poll Deep Research job.';
      res.status(502).json({ error: msg });
    }
  });

  // --- Vite / Static Frontend Serving ---
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cauvery Delta Mobility server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
