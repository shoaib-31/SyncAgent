import { prisma } from '../lib/prisma';
import type { ParsedSlot } from '@meeting/shared';

// Maps day names and time-of-day strings to actual DateTime ranges
export async function mapSlotsToDb(
  participantId: string,
  slots: ParsedSlot[],
  availableFrom = 8,
  availableTo = 20,
): Promise<void> {
  const now = new Date();

  for (const slot of slots) {
    const { startTime, endTime } = resolveSlotTime(slot, now, availableFrom, availableTo);

    if (startTime && endTime) {
      await prisma.slot.create({
        data: {
          participantId,
          startTime,
          endTime,
          confidence: slot.confidence || 'medium',
        },
      });
    }
  }
}

function resolveSlotTime(
  slot: ParsedSlot,
  referenceDate: Date,
  availableFrom: number,
  availableTo: number,
): { startTime: Date | null; endTime: Date | null } {
  const targetDate = resolveDay(slot.day, referenceDate);
  if (!targetDate) return { startTime: null, endTime: null };

  let startHour = slot.startHour != null ? slot.startHour : resolveTimeOfDay(slot.timeOfDay, availableFrom, availableTo).startHour;
  let endHour = slot.endHour != null ? slot.endHour : resolveTimeOfDay(slot.timeOfDay, availableFrom, availableTo).endHour;

  startHour = Math.max(startHour, availableFrom);
  endHour = Math.min(endHour, availableTo);
  if (startHour >= endHour) return { startTime: null, endTime: null };

  const startTime = new Date(targetDate);
  startTime.setHours(startHour, 0, 0, 0);

  const endTime = new Date(targetDate);
  endTime.setHours(endHour, 0, 0, 0);

  return { startTime, endTime };
}

function resolveDay(day: string, referenceDate: Date): Date | null {
  const dayLower = day.toLowerCase().trim();

  const dayMap: Record<string, number> = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };

  if (dayLower === 'today') return new Date(referenceDate);

  if (dayLower === 'tomorrow') {
    const d = new Date(referenceDate);
    d.setDate(d.getDate() + 1);
    return d;
  }

  const targetDay = dayMap[dayLower];
  if (targetDay === undefined) return null;

  const currentDay = referenceDate.getDay();
  let daysAhead = targetDay - currentDay;
  if (daysAhead <= 0) daysAhead += 7;

  const result = new Date(referenceDate);
  result.setDate(result.getDate() + daysAhead);
  return result;
}

function parseHour(hourStr: string, ampm?: string): number {
  let hour = parseInt(hourStr);
  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;
  if (!ampm && hour >= 1 && hour <= 7) hour += 12;
  return hour;
}

function resolveTimeOfDay(timeOfDay: string, availableFrom = 8, availableTo = 20): { startHour: number; endHour: number } {
  const lower = timeOfDay.toLowerCase().trim();

  if (lower === 'morning') return { startHour: availableFrom, endHour: 12 };
  if (lower === 'afternoon') return { startHour: 12, endHour: Math.min(17, availableTo) };
  if (lower === 'evening') return { startHour: 17, endHour: availableTo };
  if (lower === 'anytime') return { startHour: availableFrom, endHour: availableTo };

  // "after 2pm", "after 2 pm", "after 14:00"
  const afterMatch = lower.match(/after\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (afterMatch) {
    const hour = parseHour(afterMatch[1], afterMatch[3]);
    return { startHour: hour, endHour: availableTo };
  }

  // "before 11am", "before noon", "before 5pm"
  if (lower.includes('before noon') || lower.includes('before 12pm')) {
    return { startHour: availableFrom, endHour: 12 };
  }
  const beforeMatch = lower.match(/before\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (beforeMatch) {
    const hour = parseHour(beforeMatch[1], beforeMatch[3]);
    return { startHour: availableFrom, endHour: hour };
  }

  // "around 3pm", "around 3"
  const aroundMatch = lower.match(/around\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (aroundMatch) {
    const hour = parseHour(aroundMatch[1], aroundMatch[3]);
    return { startHour: Math.max(availableFrom, hour - 1), endHour: Math.min(availableTo, hour + 1) };
  }

  // "2pm-4pm", "2pm - 4pm", "2-4pm", "14:00-16:00"
  const rangeMatch = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*[-–to]+\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (rangeMatch) {
    const endAmPm = rangeMatch[6] || rangeMatch[3];
    const startHour = parseHour(rangeMatch[1], rangeMatch[3] || endAmPm);
    const endHour = parseHour(rangeMatch[4], endAmPm);
    return { startHour, endHour };
  }

  // Specific time: "3pm", "3:00pm", "15:00"
  const match = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (match) {
    const hour = parseHour(match[1], match[3]);
    return { startHour: hour, endHour: hour + 1 };
  }

  return { startHour: availableFrom, endHour: availableTo };
}
