import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createLogger, Workspace, type Logger } from '@motion-graphics-mcp/core';
import { registerPrompts } from './prompts.js';
import { Session } from './session.js';
import { parseToolsets, TOOLSETS, type Toolset } from './toolsets.js';
import { registerAssetTools } from './tools/assets.js';
import { registerLayerTools } from './tools/layers.js';
import { registerLottieTools } from './tools/lottie.js';
import { registerProjectTools } from './tools/project.js';
import { registerQaTools } from './tools/qa.js';
import { registerRenderTools } from './tools/render.js';
import { registerUtilityTools } from './tools/utils.js';

export const SERVER_NAME = 'motion-graphics-mcp';
export const SERVER_VERSION = '0.1.0';

export const INSTRUCTIONS = `Local-first motion graphics engine. Workflow:
1. create_project (or open_project). Coordinates: composition pixels with [0,0] at the TOP-LEFT, +y down; the frame centre is [width/2, height/2]. Shapes/text/images are drawn centred on their own position. New top-level layers without a position are placed at the frame centre. Times are seconds.
2. Build: add_layer / apply_animation_preset (templates build whole scenes) / animate_text / create_particle_system / animate_character / morph_shape.
3. Animate: animate_property (whole tracks), add_keyframe, set_easing (named, cubicBezier, spring, steps).
4. Check cheaply before rendering: preview_scene (contact sheet image), validate_timeline, critique_animation.
5. render_video (verified with ffprobe, returns a contact sheet). Long renders: wait=false + get_render_progress. For apps and the web, export_lottie writes a Lottie file and checks it frame by frame against the engine; import_lottie turns a Lottie file into editable layers.
Every edit is saved as a revision (restore_project_revision undoes). Destructive tools need confirm: true. Paths must stay inside the authorized workspace.
list_capabilities lists property paths, easings and renderer support; list_presets lists presets with parameter schemas. The prompts motion-design and lottie-export hold the full working guides.`;

export interface ServerOptions {
  roots: string[];
  logger?: Logger;
  renderTimeoutMs?: number;
  maxConcurrentRenders?: number;
  /** Tool groups to offer (each entry may be comma-separated). Omitted or "all": every group. */
  toolsets?: string[];
}

/** Server instructions, noting which tool groups are switched off so the agent does not look for them. */
export function serverInstructions(enabled: ReadonlySet<Toolset>): string {
  const disabled = TOOLSETS.filter((t) => !enabled.has(t));
  if (disabled.length === 0) return INSTRUCTIONS;
  return `${INSTRUCTIONS}\nThis server was started with --toolsets ${[...enabled].join(',')}: tools and prompts of the ${disabled.join(', ')} group${disabled.length > 1 ? 's are' : ' is'} not available, including any named above.`;
}

export function createServer(options: ServerOptions): { server: McpServer; session: Session } {
  const logger = options.logger ?? createLogger();
  const workspace = new Workspace(options.roots);
  const toolsets = parseToolsets(options.toolsets);
  const session = new Session(workspace, logger, {
    renderTimeoutMs: options.renderTimeoutMs ?? 30 * 60_000,
    maxConcurrentRenders: options.maxConcurrentRenders ?? 1,
    toolsets,
  });
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: serverInstructions(toolsets), capabilities: { tools: {}, logging: {} } });
  registerProjectTools(server, session);
  registerLayerTools(server, session);
  registerAssetTools(server, session);
  registerRenderTools(server, session);
  registerQaTools(server, session);
  registerLottieTools(server, session);
  registerUtilityTools(server, session);
  registerPrompts(server, session);
  return { server, session };
}

export { loadSkill, SKILLS_DIR, type Skill } from './prompts.js';
export { Session } from './session.js';
export { RenderJobManager } from './jobs.js';
export { type ToolCatalogEntry } from './toolkit.js';
export { ALWAYS_ENABLED, parseToolsets, TOOLSET_META_KEY, TOOLSETS, type Toolset } from './toolsets.js';
