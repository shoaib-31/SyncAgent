import { chatCompletion, cleanJson } from '../lib/llm';
import type { ParsedCall } from '@meeting/shared';

export async function parseTranscript(
  transcript: string,
  callType: string,
  availableFrom = 8,
  availableTo = 20,
): Promise<ParsedCall> {
  try {
    const today = new Date();
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const todayStr = `${dayNames[today.getDay()]}, ${today.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`;

    const prompt = `Today is ${todayStr}.

Extract structured data from this scheduling call transcript.
Return ONLY valid JSON, no other text, no markdown code blocks.

{
  "outcome": "answered | declined | no_answer | confirmed",
  "availableSlots": [
    {
      "day": "string — exact day name e.g. Wednesday, or Saturday, Sunday for weekends",
      "timeOfDay": "string — preserve EXACTLY what was said e.g. 'after 2pm', 'before 11am', '3pm', 'morning'",
      "startHour": "number — 24h format start hour. e.g. 'after 2pm' → 14, 'morning' → ${availableFrom}, 'before 11am' → ${availableFrom}",
      "endHour": "number — 24h format end hour. e.g. 'after 2pm' → ${availableTo}, 'morning' → 12, 'before 11am' → 11",
      "confidence": "high|medium|low"
    }
  ],
  "unavailableTimes": [
    { "day": "string", "reason": "string or null" }
  ],
  "softPreferences": ["string array e.g. prefers mornings"],
  "objections": ["string array e.g. Tuesday is completely blocked"],
  "verballyConfirmed": true | false | null,
  "tone": "cooperative | rushed | hesitant | chatty | neutral",
  "toneNotes": "short string for next call, e.g. sounded rushed — keep brief",
  "rawSummary": "1-2 sentence plain english summary"
}

The scheduling window is ${availableFrom}:00 to ${availableTo}:00 (24h). All slots must fall within this window.

CRITICAL — startHour / endHour rules (24-hour format):
- "after 2pm" → startHour: 14, endHour: ${availableTo}
- "before 11am" → startHour: ${availableFrom}, endHour: 11
- "before noon" → startHour: ${availableFrom}, endHour: 12
- "around 3pm" → startHour: 14, endHour: 16
- "3pm" (exact) → startHour: 15, endHour: 16
- "2pm-4pm" / "2 to 4" → startHour: 14, endHour: 16
- "morning" → startHour: ${availableFrom}, endHour: 12
- "afternoon" → startHour: 12, endHour: ${Math.min(17, availableTo)}
- "evening" → startHour: 17, endHour: ${availableTo}
- "anytime" → startHour: ${availableFrom}, endHour: ${availableTo}
Use your best judgment for ambiguous phrases. startHour is always inclusive, endHour is exclusive.

If they mention weekends generically, create separate entries for Saturday and Sunday.
If they say "today", use "${dayNames[today.getDay()]}" as the day.
If they say "tomorrow", use "${dayNames[(today.getDay() + 1) % 7]}" as the day.
If they say "whole day" or "all day", use startHour: ${availableFrom}, endHour: ${availableTo}.

IMPORTANT: Only extract slots the participant ACTUALLY mentioned. Do NOT invent or hallucinate slots that were not discussed.

Call type: ${callType}
Transcript:
${transcript}`;

    const text = await chatCompletion([
      { role: 'user', content: prompt },
    ], { temperature: 0.3 });

    return JSON.parse(cleanJson(text)) as ParsedCall;
  } catch (err) {
    console.error('[TranscriptParser] Failed to parse transcript:', err);
    return {
      outcome: 'answered',
      availableSlots: [],
      unavailableTimes: [],
      softPreferences: [],
      objections: [],
      verballyConfirmed: null,
      tone: 'neutral',
      toneNotes: '',
      rawSummary: 'Transcript parsing failed — raw transcript stored',
    };
  }
}
