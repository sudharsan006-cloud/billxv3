import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate';
import { validate } from '../../middleware/validate';
import { recordAuditLog } from '../../middleware/audit';
import { getConfiguredProviders } from '../ai/llmRouter';
import { handleAssistantQuestion } from './assistantTools';

const router = Router();

const askSchema = z.object({
  question: z.string().trim().min(2).max(500),
  projectId: z.string().uuid().optional().nullable(),
});

// GET /api/assistant/status — never returns API keys
router.get('/status', authenticate, (_req, res) => {
  const providers = getConfiguredProviders();
  res.json({
    success: true,
    data: {
      aiEnabled: providers.length > 0,
      providersConfigured: providers,
      mode: providers.length > 0 ? 'ai_with_fallback' : 'direct_only',
    },
  });
});

// POST /api/assistant/ask — read-only intent-to-tool RBAC query
router.post('/ask', authenticate, validate({ body: askSchema }), async (req, res) => {
  const body = req.body as z.infer<typeof askSchema>;
  const result = await handleAssistantQuestion({
    question: body.question,
    userId: req.auth!.userId,
    role: req.auth!.role,
    projectId: body.projectId ?? null,
  });

  await recordAuditLog({
    actorId: req.auth!.userId,
    actorRole: req.auth!.role,
    action: 'ASSISTANT_QUERY',
    resourceType: 'Assistant',
    projectId: body.projectId ?? null,
    metadata: {
      tool: result.tool,
      mode: result.mode,
      provider: result.provider,
      projectCode: result.projectCode,
      redacted: Boolean(result.redacted),
    },
    req,
  });

  res.json({ success: true, data: result });
});

export default router;
