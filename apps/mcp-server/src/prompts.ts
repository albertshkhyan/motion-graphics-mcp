import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { Session } from './session.js';
import type { Toolset } from './toolsets.js';

/**
 * The repository's skills/ folder (apps/mcp-server/dist → ../../../skills). The same SKILL.md files
 * serve agent skill loaders (Claude Code, Cursor) and the MCP prompts below, so there is one copy.
 */
export const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../skills');

export interface Skill {
  name: string;
  description: string;
  /** Markdown after the front matter. */
  body: string;
}

/** Read skills/<name>/SKILL.md, or null when it is not there. */
export function loadSkill(name: string, dir: string = SKILLS_DIR): Skill | null {
  const file = path.join(dir, name, 'SKILL.md');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const field = (key: string) => (fm ? new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(fm[1]!)?.[1]?.trim() : undefined);
  return { name: field('name') ?? name, description: field('description') ?? '', body: (fm ? text.slice(fm[0].length) : text).trim() };
}

function userMessage(text: string): GetPromptResult {
  return { messages: [{ role: 'user', content: { type: 'text', text } }] };
}

/** Prompt arguments are strings in MCP; every argument here is optional. */
type PromptArgs = Record<string, z.ZodOptional<z.ZodString>>;

interface PromptSpec {
  skill: string;
  title: string;
  /** Prompt is offered only when every one of these groups is enabled. */
  requires: Toolset[];
  args: PromptArgs;
  /** The request appended after the guide, from the prompt arguments; null for the guide alone. */
  task: (args: Record<string, string | undefined>) => string | null;
}

function definePrompt(server: McpServer, session: Session, spec: PromptSpec): void {
  if (!spec.requires.every((t) => session.toolsets.has(t))) return;
  const skill = loadSkill(spec.skill);
  if (!skill) {
    session.logger.warn('skill file not found; prompt not offered', { skill: spec.skill, dir: SKILLS_DIR });
    return;
  }
  server.registerPrompt(spec.skill, { title: spec.title, description: skill.description, argsSchema: spec.args }, (args) => {
    const task = spec.task(args);
    return userMessage(task ? `${skill.body}\n\n---\n\n${task}` : skill.body);
  });
}

/** MCP prompts: the agent skills in skills/, for clients that load prompts rather than skill files. */
export function registerPrompts(server: McpServer, session: Session): void {
  definePrompt(server, session, {
    skill: 'motion-design',
    title: 'Motion design guide',
    requires: [],
    args: { brief: z.string().optional().describe('What to make, e.g. "a 3 s logo reveal for a 1080x1080 post"') },
    task: ({ brief }) => (brief?.trim() ? `Following the guide above, make this: ${brief.trim()}` : null),
  });

  definePrompt(server, session, {
    skill: 'lottie-export',
    title: 'Lottie export guide',
    requires: ['lottie'],
    args: {
      project: z.string().optional().describe('Project directory to export from'),
      target: z.string().optional().describe('Composition id to export'),
    },
    task: ({ project, target }) => {
      if (!project?.trim()) return null;
      const comp = target?.trim() ? `composition "${target.trim()}"` : 'the main composition (find its id with inspect_project)';
      return `Following the guide above, export ${comp} of the project at ${project.trim()} to Lottie, then report the file, its size, the schema check, the verification and every omission.`;
    },
  });
}
