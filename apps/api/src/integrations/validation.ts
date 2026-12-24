import { z } from 'zod';
import { isStorable } from '../lib/text.js';
import type { NormalizeResult, ValidationIssue } from './types.js';

export function issuesFrom(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((i) => ({ path: i.path.join('.') || '(record)', message: i.message }));
}

export function invalid(
  externalId: string | null,
  issues: ValidationIssue[],
  code = 'validation_failed',
): NormalizeResult {
  const summary = issues
    .slice(0, 3)
    .map((i) => `${i.path}: ${i.message}`)
    .join('; ');
  return {
    kind: 'invalid',
    externalId,
    code,
    message: summary || 'Record failed validation',
    issues,
  };
}

/** Required text from a source system, refused when it holds characters no database column can store. */
export const sourceText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'Required')
    .max(max)
    .refine(isStorable, 'Contains characters that cannot be stored');

/** True for a real calendar date in YYYY-MM-DD form (rejects 2019-13-45, 2023-02-30). */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const externalIdOf = (raw: unknown, field: string): string | null => {
  const value = (raw as Record<string, unknown> | null)?.[field];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
};
