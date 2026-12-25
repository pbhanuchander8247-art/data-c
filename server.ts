import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description: 'Clear, helpful, concise answer tailored to the uploaded dataset schema and stats. Use plain prose (short paragraphs or brief bullets).',
    },
    suggestedActions: {
      type: 'array',
      description: 'Up to 3 directly executable Pandas cleaning actions relevant to the user question and actual dataset issues. Empty array if no action is warranted.',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'normalize_placeholders',
              'strip_whitespace',
              'case_normalize',
              'drop_duplicates',
              'fill_missing',
              'drop_missing_rows',
              'drop_columns',
              'cast_type',
              'auto_cast',
            ],
          },
          label: {
            type: 'string',
            description: 'Short button-friendly action label (max 8 words).',
          },
          reason: {
            type: 'string',
            description: 'One concise sentence explaining why this action helps based on the dataset stats.',
          },
          columns: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exact column names from the dataset schema. Omit or pass empty array to target all eligible columns.',
          },
          strategy: {
            type: 'string',
            enum: ['mean', 'median', 'mode', 'constant', 'ffill', 'bfill'],
            description: 'Used when type is fill_missing.',
          },
          constantValue: {
            type: 'string',
            description: 'Used when type is fill_missing and strategy is constant.',
          },
          caseMode: {
            type: 'string',
            enum: ['lower', 'upper', 'title'],
            description: 'Used when type is case_normalize.',
          },
          targetType: {
            type: 'string',
            enum: ['numeric', 'datetime', 'boolean', 'string'],
            description: 'Used when type is cast_type.',
          },
          keep: {
            type: 'string',
            enum: ['first', 'last', 'none'],
            description: 'Used when type is drop_duplicates.',
          },
          how: {
            type: 'string',
            enum: ['any', 'all'],
            description: 'Used when type is drop_missing_rows.',
          },
        },
        required: ['type', 'label', 'reason'],
      },
    },
  },
  required: ['reply', 'suggestedActions'],
};

const SYSTEM_INSTRUCTION = [
  'You are an expert Python Pandas data cleaning assistant embedded inside TidyFrame, a browser-based data cleaning and visualization workbench.',
  'Always ground your answers in the exact dataset summary JSON provided (column names, Pandas dtypes, roles, null percentages, duplicate counts, whitespace anomalies, numeric IQR/outlier stats, and already-applied steps).',
  'Be concise, direct, and practical. Explain trade-offs clearly (e.g., mean vs. median imputation when outliers exist, or errors="coerce" creating NaN values during type casting).',
  'When recommending cleaning steps, populate suggestedActions ONLY with exact column names present in the schema. Do not invent columns. Limit suggestedActions to at most 3 high-impact actions.',
  'Never output placeholders for API keys or reference internal platform details.',
].join('\n');

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/assistant/chat', async (req, res) => {
    try {
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Gemini API key is not configured yet. Please check Settings > Secrets.',
        });
        return;
      }

      const body = req.body as {
        message?: unknown;
        history?: Array<{ role?: string; text?: string }>;
        datasetContext?: Record<string, unknown>;
      };

      const userMessage = typeof body?.message === 'string' ? body.message.trim() : '';
      if (!userMessage) {
        res.status(400).json({ error: 'Please enter a question for the assistant.' });
        return;
      }

      const contextSummary = JSON.stringify(body.datasetContext ?? {}, null, 0).slice(0, 12000);
      const historyLines = Array.isArray(body.history)
        ? body.history
            .slice(-6)
            .filter((h) => h && typeof h.text === 'string' && (h.role === 'user' || h.role === 'assistant'))
            .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text!.slice(0, 600)}`)
            .join('\n')
        : '';

      const promptParts = [
        `Active dataset summary (schema & stats only, no raw PII):\n${contextSummary}`,
      ];
      if (historyLines) {
        promptParts.push(`Recent conversation:\n${historyLines}`);
      }
      promptParts.push(`User question: ${userMessage}`);

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: promptParts.join('\n\n'),
        system_instruction: SYSTEM_INSTRUCTION,
        store: false,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'The assistant returned an empty response. Please try again.' });
        return;
      }

      let parsed: { reply?: string; suggestedActions?: unknown[] };
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { reply: rawText, suggestedActions: [] };
      }

      res.json({
        reply: typeof parsed.reply === 'string' ? parsed.reply : rawText,
        suggestedActions: Array.isArray(parsed.suggestedActions)
          ? parsed.suggestedActions.slice(0, 3)
          : [],
      });
    } catch (err) {
      const errObj = err as { status?: number; message?: string };
      const status = typeof errObj?.status === 'number' ? errObj.status : 500;
      const msg = errObj?.message || 'Unexpected error calling the AI assistant.';

      if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
        res.status(status === 403 ? 403 : 400).json({
          error: 'API key validation failed. Please verify your Gemini API key in Settings > Secrets.',
        });
        return;
      }
      if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(429).json({
          error: 'AI assistant quota reached temporarily. Please wait a moment or check Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({ error: msg });
    }
  });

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
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TidyFrame server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
