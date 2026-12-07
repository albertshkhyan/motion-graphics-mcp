import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createLogger, Workspace, type Logger } from '@motion-graphics-mcp/core';
import { Session } from './session.js';
import { registerAssetTools } from './tools/assets.js';
import { registerLayerTools } from './tools/layers.js';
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
5. render_video (verified with ffprobe, returns a contact sheet). Long renders: wait=false + get_render_progress.
Every edit is saved as a revision (restore_project_revision undoes). Destructive tools need confirm: true. Paths must stay inside the authorized workspace.
list_capabilities lists property paths, easings and renderer support; list_presets lists presets with parameter schemas.`;

export interface ServerOptions {
  roots: string[];
  logger?: Logger;
  renderTimeoutMs?: number;
  maxConcurrentRenders?: number;
}

export function createServer(options: ServerOptions): { server: McpServer; session: Session } {
  const logger = options.logger ?? createLogger();
  const workspace = new Workspace(options.roots);
  const session = new Session(workspace, logger, {
    renderTimeoutMs: options.renderTimeoutMs ?? 30 * 60_000,
    maxConcurrentRenders: options.maxConcurrentRenders ?? 1,
  });
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS, capabilities: { tools: {}, logging: {} } });
  registerProjectTools(server, session);
  registerLayerTools(server, session);
  registerAssetTools(server, session);
  registerRenderTools(server, session);
  registerQaTools(server, session);
  registerUtilityTools(server, session);
  return { server, session };
}

export { Session } from './session.js';
export { RenderJobManager } from './jobs.js';
export { registeredTools } from './toolkit.js';
