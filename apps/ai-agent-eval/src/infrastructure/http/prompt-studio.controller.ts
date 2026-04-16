/**
 * Prompt Studio Controller
 *
 * Mounted at /prompt-studio. Provides CRUD for prompts, versions, and
 * a playground for rendering and running prompts through the agent endpoint.
 *
 * Routes:
 *   GET  /prompts                              — list all prompts with latest version
 *   GET  /prompts/:id/versions                 — list all versions of a prompt
 *   GET  /prompts/:id/versions/:version        — get a specific version
 *   POST /prompts/:id/push                     — push a new version
 *   GET  /prompts/:id/pull                     — pull latest / by label / by hash
 *   POST /prompts/:id/render                   — render template with vars (no LLM)
 *   POST /prompts/:id/run                      — render + run via agent URL
 *   POST /prompts/:id/label                    — set a label on a version
 */

import { Hono } from 'hono';
import type { PushPromptUseCase } from '../../application/use-cases/push-prompt.use-case';
import type { PullPromptUseCase } from '../../application/use-cases/pull-prompt.use-case';
import type { ListPromptVersionsUseCase } from '../../application/use-cases/list-prompt-versions.use-case';
import { PromptVersionNotFoundError } from '../../application/use-cases/pull-prompt.use-case';

// ─── Types ────────────────────────────────────────────────────────────────────

type PromptStudioUseCases = {
  pushPrompt: PushPromptUseCase;
  pullPrompt: PullPromptUseCase;
  listPromptVersions: ListPromptVersionsUseCase;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function handleError(err: unknown) {
  if (err instanceof PromptVersionNotFoundError) {
    return Response.json({ error: err.message }, { status: 404 });
  }
  const message = err instanceof Error ? err.message : 'Internal error';
  return Response.json({ error: message }, { status: 500 });
}

// ─── Lightweight Mustache renderer ────────────────────────────────────────────
// Handles {{variable}}, {{{triple}}} (no escaping), and simple substitution.
// Full Mustache is available in the agent-factory-sdk; this is server-side only.

function renderMustache(template: string, vars: Record<string, unknown>): string {
  // Triple-stash (no HTML escape) — process first
  let result = template.replace(/\{\{\{(\w+)\}\}\}/g, (_, key: string) => {
    const value = vars[key as string];
    return value !== undefined ? String(value) : '';
  });
  // Double-stash (standard variable)
  result = result.replace(/\{\{([^#/!>^]?\w+)\}\}/g, (_, key: string) => {
    const value = vars[key.trim()];
    return value !== undefined ? String(value) : '';
  });
  return result;
}

// ─── Factory ──────────────────────────────────────────────────────────────────

export function createPromptStudioRoutes(useCases: PromptStudioUseCases) {
  const app = new Hono();

  // ── GET /prompts ─────────────────────────────────────────────────────────────

  app.get('/prompts', async (c) => {
    try {
      const prompts = await useCases.listPromptVersions.listPromptsWithLatestVersion();
      return c.json({ prompts });
    } catch (err) {
      return handleError(err);
    }
  });

  // ── GET /prompts/:id/versions ─────────────────────────────────────────────────

  app.get('/prompts/:id/versions', async (c) => {
    try {
      const promptId = c.req.param('id');
      const versions = await useCases.listPromptVersions.listVersions(promptId);
      return c.json({ versions });
    } catch (err) {
      return handleError(err);
    }
  });

  // ── GET /prompts/:id/versions/:version ────────────────────────────────────────

  app.get('/prompts/:id/versions/:version', async (c) => {
    try {
      const promptId = c.req.param('id');
      const versionNum = Number(c.req.param('version'));
      if (!Number.isInteger(versionNum) || versionNum < 1) {
        return c.json({ error: 'Invalid version number' }, 400);
      }
      const record = await useCases.pullPrompt.execute({ promptId, version: versionNum });
      return c.json(record);
    } catch (err) {
      return handleError(err);
    }
  });

  // ── POST /prompts/:id/push ────────────────────────────────────────────────────

  app.post('/prompts/:id/push', async (c) => {
    try {
      const promptId = c.req.param('id');
      const body = (await c.req.json()) as {
        alias?: string;
        description?: string;
        variables?: unknown[];
        template?: string;
        hash?: string;
        label?: string;
        author?: string;
      };

      if (!body.template || typeof body.template !== 'string') {
        return c.json({ error: '"template" is required' }, 400);
      }

      const result = await useCases.pushPrompt.execute({
        promptId,
        alias: typeof body.alias === 'string' ? body.alias : promptId,
        description: typeof body.description === 'string' ? body.description : '',
        variables: Array.isArray(body.variables)
          ? (body.variables as Array<{ name: string; type: string; required: boolean }>)
          : [],
        template: body.template,
        hash: typeof body.hash === 'string' ? body.hash : undefined,
        label: typeof body.label === 'string' ? body.label : undefined,
        author: typeof body.author === 'string' ? body.author : undefined,
      });

      return c.json(result, result.isNew ? 201 : 200);
    } catch (err) {
      return handleError(err);
    }
  });

  // ── GET /prompts/:id/pull ─────────────────────────────────────────────────────

  app.get('/prompts/:id/pull', async (c) => {
    try {
      const promptId = c.req.param('id');
      const { version, label, hash } = c.req.query();

      const record = await useCases.pullPrompt.execute({
        promptId,
        version: version !== undefined ? Number(version) : undefined,
        label: label ?? undefined,
        hash: hash ?? undefined,
      });

      return c.json(record);
    } catch (err) {
      return handleError(err);
    }
  });

  // ── POST /prompts/:id/render ──────────────────────────────────────────────────

  app.post('/prompts/:id/render', async (c) => {
    try {
      const promptId = c.req.param('id');
      const body = (await c.req.json()) as {
        vars?: Record<string, unknown>;
        version?: number;
        label?: string;
      };

      const record = await useCases.pullPrompt.execute({
        promptId,
        version: body.version,
        label: body.label,
      });

      const rendered = renderMustache(record.template, body.vars ?? {});
      return c.json({ rendered, version: record.version, hash: record.hash });
    } catch (err) {
      return handleError(err);
    }
  });

  // ── POST /prompts/:id/run ─────────────────────────────────────────────────────

  app.post('/prompts/:id/run', async (c) => {
    try {
      const promptId = c.req.param('id');
      const body = (await c.req.json()) as {
        vars?: Record<string, unknown>;
        version?: number;
        label?: string;
        model?: string;
      };

      // Pull the template version
      const record = await useCases.pullPrompt.execute({
        promptId,
        version: body.version,
        label: body.label,
      });

      const rendered = renderMustache(record.template, body.vars ?? {});

      // Forward to the agent endpoint
      const agentUrl = process.env['EVAL_AGENT_URL'];
      if (!agentUrl) {
        return c.json({ error: 'EVAL_AGENT_URL is not configured' }, 503);
      }

      const startMs = Date.now();

      const agentRes = await fetch(`${agentUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: rendered }],
          ...(body.model ? { model: body.model } : {}),
        }),
      });

      const latencyMs = Date.now() - startMs;

      if (!agentRes.ok) {
        const errBody = await agentRes.text().catch(() => '');
        return c.json(
          { error: `Agent responded with ${agentRes.status}: ${errBody.substring(0, 200)}` },
          502,
        );
      }

      const agentBody = (await agentRes.json()) as {
        content?: string;
        text?: string;
        usage?: { promptTokens?: number; completionTokens?: number };
      };

      return c.json({
        rendered,
        response: agentBody.content ?? agentBody.text ?? '',
        promptTokens: agentBody.usage?.promptTokens,
        completionTokens: agentBody.usage?.completionTokens,
        latencyMs,
        version: record.version,
        hash: record.hash,
      });
    } catch (err) {
      return handleError(err);
    }
  });

  // ── POST /prompts/:id/label ───────────────────────────────────────────────────

  app.post('/prompts/:id/label', async (c) => {
    try {
      const promptId = c.req.param('id');
      const body = (await c.req.json()) as { version?: number; label?: string };

      if (typeof body.version !== 'number' || typeof body.label !== 'string') {
        return c.json({ error: '"version" (number) and "label" (string) are required' }, 400);
      }

      await useCases.listPromptVersions.setVersionLabel(promptId, body.version, body.label);
      return c.json({ ok: true, promptId, version: body.version, label: body.label });
    } catch (err) {
      return handleError(err);
    }
  });

  return app;
}
