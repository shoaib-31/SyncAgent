const LLM_BASE_URL = process.env.LLM_BASE_URL || 'http://localhost:11434';
const LLM_MODEL = process.env.LLM_MODEL || 'qwen2.5:1.5b';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OllamaChatResponse {
  message: { role: string; content: string };
  done: boolean;
  done_reason?: string;
  eval_count?: number;
}

export async function chatCompletion(
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number } = {},
): Promise<string> {
  const { temperature = 0.7, maxTokens = 4096 } = opts;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120_000);

  try {
    const res = await fetch(`${LLM_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: LLM_MODEL,
        messages,
        stream: false,
        think: false,
        options: {
          temperature,
          num_predict: maxTokens,
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`LLM request failed (${res.status}): ${body}`);
    }

    const data: OllamaChatResponse = await res.json();
    const content = data.message.content;
    if (!content) {
      throw new Error('LLM returned empty content');
    }
    return content;
  } finally {
    clearTimeout(timeout);
  }
}

export function cleanJson(text: string): string {
  let cleaned = text;
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  cleaned = cleaned.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  const blocks = extractJsonBlocks(cleaned);
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      JSON.parse(blocks[i]);
      return blocks[i];
    } catch { /* try previous match */ }
  }

  return cleaned;
}

function extractJsonBlocks(text: string): string[] {
  const blocks: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '{' || text[i] === '[') {
      const open = text[i];
      const close = open === '{' ? '}' : ']';
      let depth = 1;
      let inString = false;
      let escaped = false;
      let j = i + 1;
      while (j < text.length && depth > 0) {
        const ch = text[j];
        if (escaped) { escaped = false; }
        else if (ch === '\\') { escaped = true; }
        else if (ch === '"') { inString = !inString; }
        else if (!inString) {
          if (ch === open) depth++;
          else if (ch === close) depth--;
        }
        j++;
      }
      if (depth === 0) {
        blocks.push(text.slice(i, j));
        i = j;
        continue;
      }
    }
    i++;
  }
  return blocks;
}
