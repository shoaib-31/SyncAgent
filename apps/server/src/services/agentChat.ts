import { chatCompletion, cleanJson } from '../lib/llm';
import type { SimulatorMessage } from '@meeting/shared';

export interface AgentReply {
  message: string;
  endCall: boolean;
}

export async function generateAgentReply(
  systemPrompt: string,
  messages: SimulatorMessage[]
): Promise<AgentReply> {
  try {
    const today = new Date();
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const todayStr = `${dayNames[today.getDay()]}, ${today.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`;

    const chatMessages: { role: 'system' | 'user' | 'assistant'; content: string }[] = [
      {
        role: 'system',
        content: `${systemPrompt}

Today is ${todayStr}.

RULES:
- Reply with ONLY a JSON object: {"message":"your spoken reply","endCall":false}
- No text outside the JSON object.
- Accept broad answers like "after 12pm", "whole day", "anytime Wednesday" — do NOT push for exact hours.
- When they give availability, repeat it back naturally to confirm, then ask if any other day also works.
- Do NOT invent or assume availability they did not mention.
- Do NOT reference any information the participant has not told you in this conversation.
- Keep replies short and natural — like a real phone call, not a chatbot.

CRITICAL — endCall rules:
- endCall must be false unless your message is a FINAL goodbye (e.g. "Thanks so much, have a great day!").
- If your message asks a question or invites a response, endCall MUST be false.
- You need AT LEAST 2 user replies with actual availability info before you can end the call.
- The goodbye message must confirm what you collected and thank them — only THEN set endCall to true.`,
      },
    ];

    for (const m of messages) {
      if (m.sender === 'agent') {
        chatMessages.push({
          role: 'assistant',
          content: JSON.stringify({ message: m.content, endCall: false }),
        });
      } else {
        chatMessages.push({ role: 'user', content: m.content });
      }
    }

    const text = await chatCompletion(chatMessages, { temperature: 0.4 });
    const cleaned = cleanJson(text);
    try {
      const parsed = JSON.parse(cleaned);
      const message = String(parsed.message || cleaned);
      let endCall = !!parsed.endCall;

      if (endCall && message.includes('?')) {
        endCall = false;
      }

      const userMessageCount = messages.filter(m => m.sender === 'user').length;
      if (endCall && userMessageCount < 2) {
        endCall = false;
      }

      return { message, endCall };
    } catch {
      return { message: cleaned, endCall: false };
    }
  } catch (err) {
    console.error('[AgentChat] Failed to generate reply:', err);
    return {
      message: "Sorry, could you repeat that? I want to make sure I get your availability right.",
      endCall: false,
    };
  }
}
