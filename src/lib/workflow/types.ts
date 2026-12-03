import type { Category } from '../../tools';

export interface Step { action: string; value?: string | number }
export interface Action {
  label: string;
  module: Exclude<Category, 'workflows'>;
  /** Slug of the corresponding tool in the hub. */
  tool: string;
  input: string | string[];
  /** A format, a family, or "same" for byte-preserving operations such as rename. */
  output: string;
  batch?: boolean;
  cloud?: boolean;
  field?: { label: string; options?: readonly string[]; min?: number; max?: number; initial: string | number; hint?: string };
}
