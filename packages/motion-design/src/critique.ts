import { allLayers, type Composition, type Layer, type Project } from '@motion-graphics-mcp/scene-schema';
import type { ClippingFinding, MotionAnalysis, Recommendation } from '@motion-graphics-mcp/visual-qa';
import { contrastRatio } from '@motion-graphics-mcp/timeline';

interface LayerInfo {
  comp: Composition;
  layer: Layer;
}

function findLayerInfo(project: Project, layerId: string): LayerInfo | undefined {
  for (const comp of project.compositions) {
    const layer = allLayers(comp).find((l) => l.id === layerId);
    if (layer) return { comp, layer };
  }
  return undefined;
}

/** The keyframe that starts the segment covering a time on the most relevant positional track. */
function segmentKeyframe(layer: Layer, time: number): { property: string; time: number } | null {
  for (const property of ['transform.position', 'motionPath.progress', 'transform.scale', 'transform.rotation']) {
    const track = layer.tracks[property];
    if (!track || track.keyframes.length < 2) continue;
    const ks = [...track.keyframes].sort((a, b) => a.time - b.time);
    for (let i = 0; i < ks.length - 1; i++) {
      if (time >= ks[i]!.time - 0.05 && time <= ks[i + 1]!.time + 0.05) return { property, time: ks[i]!.time };
    }
  }
  return null;
}

function backgroundColor(comp: Composition): string | null {
  if (typeof comp.background === 'string') return comp.background;
  if (comp.background && 'stops' in comp.background) return comp.background.stops[0]?.color ?? null;
  return null;
}

/**
 * Principle-based critique: converts measured motion (from rendered geometry) and the timeline
 * into concrete, prioritised recommendations with tool calls that implement them.
 */
export function critique(project: Project, analysis: MotionAnalysis, clipping: ClippingFinding[] = []): Recommendation[] {
  const recs: Recommendation[] = [];
  const compId = analysis.target === 'sequence' ? undefined : analysis.target;
  const diag = Math.hypot(analysis.width, analysis.height);

  for (const lm of analysis.layers) {
    const info = findLayerInfo(project, lm.layerId);
    const layer = info?.layer;
    const composition = compId ?? info?.comp.id;
    for (const m of lm.movements) {
      if (m.duration < 0.1 && m.distance > 20) {
        recs.push({ principle: 'timing', severity: 'minor', layerId: lm.layerId, message: `A ${Math.round(m.distance)}px move at ${m.start.toFixed(2)}s lasts only ${(m.duration * 1000).toFixed(0)} ms and will read as a jump`, suggestion: 'Stretch the move to at least 150–250 ms.' });
        continue;
      }
      const seg = layer ? segmentKeyframe(layer, m.start) : null;
      if (m.speedVariation < 0.08 && m.duration > 0.25 && m.startAbruptness > 0.6) {
        const toolCall = seg && composition ? { tool: 'set_easing', arguments: { compositionId: composition, layerId: lm.layerId, property: seg.property, time: seg.time, easing: 'easeInOutCubic' } } : undefined;
        recs.push({ principle: 'slow-in-slow-out', severity: 'major', layerId: lm.layerId, message: `Movement at ${m.start.toFixed(2)}–${m.end.toFixed(2)}s has constant speed with abrupt start and stop (mechanical, linear feel)`, suggestion: 'Ease the move: easeOutCubic for entrances, easeInCubic for exits, easeInOutCubic for on-screen moves.', ...(toolCall ? { toolCall } : {}) });
      } else if (m.startAbruptness > 0.7 && m.endAbruptness > 0.7 && m.duration > 0.2) {
        recs.push({ principle: 'slow-in-slow-out', severity: 'minor', layerId: lm.layerId, message: `Movement at ${m.start.toFixed(2)}s starts and stops at near-peak speed`, suggestion: 'Use an ease-in-out curve so the layer accelerates and settles.' });
      }
      const rel = m.peakSpeed / diag;
      if (!m.overshoot && m.distance > 150 && m.endAbruptness < 0.3 && m.duration >= 0.3) {
        const toolCall = seg && composition ? { tool: 'set_easing', arguments: { compositionId: composition, layerId: lm.layerId, property: seg.property, time: seg.time, easing: { type: 'spring', stiffness: 180, damping: 14, mass: 1, velocity: 0 } } } : undefined;
        recs.push({ principle: 'follow-through', severity: 'suggestion', layerId: lm.layerId, message: `The ${Math.round(m.distance)}px move ending at ${m.end.toFixed(2)}s stops dead without follow-through`, suggestion: 'Add a small overshoot-and-settle with easeOutBack or a spring easing for a livelier landing.', ...(toolCall ? { toolCall } : {}) });
      }
      if (m.startAbruptness > 0.5 && m.distance > 400 && m.duration > 0.3) {
        recs.push({ principle: 'anticipation', severity: 'suggestion', layerId: lm.layerId, message: `Large move (${Math.round(m.distance)}px) at ${m.start.toFixed(2)}s starts without anticipation`, suggestion: 'Precede it with a 5–15% counter-move or use easeInOutBack.' });
      }
      if (rel > 0.6 && layer && !(layer.tracks['transform.scale']?.keyframes ?? []).some((k) => Array.isArray(k.value) && Math.abs(k.value[0] - k.value[1]) > 0.05)) {
        recs.push({ principle: 'squash-stretch', severity: 'suggestion', layerId: lm.layerId, message: `Fast movement (${lm.peakSpeedRelative.toFixed(2)} diagonals/s) with no squash/stretch`, suggestion: 'Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.' });
      }
      if (m.distance > 0.4 * diag && layer && !layer.motionPath && m.speedVariation >= 0.08) {
        recs.push({ principle: 'arcs', severity: 'suggestion', layerId: lm.layerId, message: `Long straight travel (${Math.round(m.distance)}px) at ${m.start.toFixed(2)}s`, suggestion: 'Curve the path with create_motion_path for a more natural arc.' });
      }
    }
    if (lm.maxOpacityFlipsPerSecond > 3) {
      recs.push({ principle: 'flashing', severity: 'critical', layerId: lm.layerId, message: `Layer flashes ${lm.maxOpacityFlipsPerSecond} times within one second (WCAG 2.3.1 limit is 3)`, suggestion: 'Reduce flicker frequency to ≤ 3 per second or lower the opacity contrast.' });
    }
    if (layer?.type === 'text' && info && typeof layer.fill === 'string') {
      const bg = backgroundColor(info.comp);
      if (bg) {
        const ratio = contrastRatio(layer.fill, bg);
        if (ratio < 4.5) recs.push({ principle: 'ui-accessibility', severity: ratio < 3 ? 'major' : 'minor', layerId: lm.layerId, message: `Text contrast against the background is ${ratio.toFixed(2)}:1 (WCAG AA needs 4.5:1)`, suggestion: 'Lighten/darken the text fill or add a backing shape.', toolCall: { tool: 'update_layer', arguments: { compositionId: info.comp.id, layerId: lm.layerId, patch: { fill: '#ffffff' } } } });
      }
      const words = layer.text.content.split(/\s+/).filter(Boolean).length;
      const visible = (lm.visibleTo ?? 0) - (lm.visibleFrom ?? 0);
      const needed = Math.max(1, words / 3);
      if (visible > 0 && visible < needed * 0.8) recs.push({ principle: 'natural-timing', severity: 'minor', layerId: lm.layerId, message: `"${layer.text.content.slice(0, 40)}" is readable for ${visible.toFixed(2)}s but ${words} words need ~${needed.toFixed(1)}s`, suggestion: 'Hold the text longer or shorten the copy.' });
    }
  }

  for (const group of analysis.simultaneousStarts) {
    recs.push({ principle: 'staggering', severity: 'minor', layerId: null, message: `${group.layerIds.length} layers start moving at ${group.time.toFixed(2)}s simultaneously (${group.layerIds.slice(0, 6).join(', ')})`, suggestion: 'Offset their start times by 40–80 ms in order of importance (staging / visual hierarchy).' });
  }
  for (const span of analysis.idleSpans) {
    if (span.end - span.start > 1.5) recs.push({ principle: 'natural-timing', severity: 'suggestion', layerId: null, message: `Nothing moves between ${span.start.toFixed(2)}s and ${span.end.toFixed(2)}s`, suggestion: 'Add subtle secondary motion (slow drift, camera push-in) or tighten the timeline.' });
  }

  // Reduced motion
  const comps = analysis.target === 'sequence' ? project.scenes.map((s) => project.compositions.find((c) => c.id === s.compositionId)).filter((c): c is Composition => !!c) : project.compositions.filter((c) => c.id === analysis.target);
  const bigMove = analysis.layers.some((l) => l.movements.some((m) => m.distance > diag / 3)) || comps.some((c) => c.camera.tracks['camera.zoom']);
  if (bigMove && comps.some((c) => !c.reducedMotionCompositionId)) {
    recs.push({ principle: 'reduced-motion', severity: 'minor', layerId: null, message: 'Large movement or camera zoom without a reduced-motion alternative', suggestion: 'duplicate_scene, replace slides/zooms with short cross-fades, and set reducedMotionCompositionId on the original composition.' });
  }

  for (const c of clipping) {
    if (c.kind === 'outside-safe-area') recs.push({ principle: 'cinematic-composition', severity: 'minor', layerId: c.layerId, message: c.message, suggestion: 'Move or scale the text inside the title-safe area.' });
    else if (c.kind === 'partially-outside' && c.maxOverflow > 4) recs.push({ principle: 'cinematic-composition', severity: 'major', layerId: c.layerId, message: c.message, suggestion: 'Reposition or rescale so the element is framed intentionally (or confirm the crop is deliberate).' });
  }

  // Performance (mobile targets)
  for (const comp of comps) {
    for (const layer of allLayers(comp)) {
      if (layer.type === 'particles' && layer.emitter.burst + layer.emitter.rate * comp.duration > 300) recs.push({ principle: 'performance', severity: 'suggestion', layerId: layer.id, message: `Particle layer may emit ${Math.round(layer.emitter.burst + layer.emitter.rate * comp.duration)} particles`, suggestion: 'For mobile/real-time exports keep particle counts under ~300 or pre-render to video/sprite sheet.' });
    }
  }

  const order = { critical: 0, major: 1, minor: 2, suggestion: 3 } as const;
  return recs.sort((a, b) => order[a.severity] - order[b.severity]);
}
