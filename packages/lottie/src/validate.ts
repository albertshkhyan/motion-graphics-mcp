import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

interface RawIssue {
  type: 'error' | 'warning';
  warning?: 'type' | 'property';
  message: string;
  path: string;
  name: string;
  docs: string;
}

interface Validator {
  validate(data: unknown, showWarnings?: boolean): RawIssue[];
}

export interface LottieIssue {
  severity: 'error' | 'warning';
  /** JSON path of the offending value, e.g. "/layers/0/ks/o". */
  path: string;
  message: string;
  /** Link to the relevant page of the Lottie specification. */
  docs: string;
}

export interface LottieValidation {
  /** Version of the Lottie specification schema used. */
  spec: string;
  valid: boolean;
  errors: LottieIssue[];
  warnings: LottieIssue[];
  /**
   * Properties outside Lottie 1.0 that the file uses on purpose because lottie-web, Skottie and the
   * mobile players need them (bodymovin version, track matte flag, blend mode, mask flag and mask
   * fields lottie-web reads, and native text: text layers and the font list). They are counted here
   * instead of being reported as warnings; native text appears as "text layer (ty 5)" and "fonts".
   */
  extensions: Record<string, number>;
}

/** Widely supported bodymovin properties outside the 1.0 schema. */
const PLAYER_EXTENSIONS = new Set(['v', 'td', 'bm', 'hasMask', 'inv', 'x', 'nm', 'fonts']);

let cached: Validator | null = null;

function validator(): Validator {
  if (!cached) {
    const { Ajv2020 } = require('ajv/dist/2020') as { Ajv2020: unknown };
    const { LottieValidator, get_schema_path } = require('@lottie-animation-community/lottie-specs/src/validator-node.js') as {
      LottieValidator: new (ajv: unknown, schema: unknown) => Validator;
      get_schema_path: () => string;
    };
    cached = new LottieValidator(Ajv2020, JSON.parse(fs.readFileSync(get_schema_path(), 'utf8')));
  }
  return cached;
}

export const LOTTIE_SPEC_VERSION = '1.0';

/** Validate Lottie JSON against the official Lottie 1.0 JSON schema (lottie-specs). */
export function validateLottie(data: unknown): LottieValidation {
  const issues = validator().validate(data, true);
  const errors: LottieIssue[] = [];
  const warnings: LottieIssue[] = [];
  const extensions: Record<string, number> = {};
  for (const i of issues) {
    const issue: LottieIssue = { severity: i.type, path: i.path, message: i.message, docs: i.docs };
    if (i.type === 'error') {
      errors.push(issue);
      continue;
    }
    const prop = i.warning === 'property' ? /unknown property ['"]?([A-Za-z0-9_]+)['"]?/.exec(i.message)?.[1] : undefined;
    if (prop && PLAYER_EXTENSIONS.has(prop)) {
      extensions[prop] = (extensions[prop] ?? 0) + 1;
      continue;
    }
    // Text layers are a bodymovin extension every major player supports (outside the 1.0 schema).
    if (i.warning === 'type' && /^Layer has unknown 'ty' value 5$/.test(i.message)) {
      extensions['text layer (ty 5)'] = (extensions['text layer (ty 5)'] ?? 0) + 1;
      continue;
    }
    warnings.push(issue);
  }
  return { spec: LOTTIE_SPEC_VERSION, valid: errors.length === 0, errors, warnings, extensions };
}
