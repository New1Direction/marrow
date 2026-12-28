// Copy-paste production TypeScript entrypoint for Vercel AI SDK (`ai` + `@marrow/sdk`).
// Install `ai` and your model provider (e.g. `@ai-sdk/openai` or `@ai-sdk/anthropic`) to run with a live LLM.
import { generateText, stepCountIs } from 'ai';
import { openai } from '@ai-sdk/openai';
import { createMarrow } from '@marrow/sdk';
import { createGuardedVercelTools } from './agent.mjs';

export async function runProductionVercelAgent(targetUrl: string): Promise<string> {
  const marrow = createMarrow();
  try {
    await marrow.createProfiles(1);
    const tools = createGuardedVercelTools(marrow, {
      profile: 'core',
      defaultProfile: 'p1',
      blockMethods: ['DELETE'],
    });

    const { text } = await generateText({
      model: openai('gpt-4o-mini'),
      tools,
      stopWhen: stepCountIs(8),
      system:
        'Use Marrow tools in low-token mode (interactive=true, diff=true, sanitize=true). ' +
        'Respect preview guardrail rejections and never delete production resources.',
      prompt: `Inspect ${targetUrl}, archive stale logs, and summarize the resulting cluster state.`,
    });

    return text;
  } finally {
    await marrow.close();
  }
}
