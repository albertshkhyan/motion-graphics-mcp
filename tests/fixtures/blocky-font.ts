import opentype from 'opentype.js';

/**
 * A tiny OpenType (CFF) font of family "Blocky": every ASCII letter and digit is a solid block. It stands in
 * for a font from elsewhere (not Poppins), so tests can tell which font a player actually used.
 */
export function blockyFont(style: 'Regular' | 'Bold' = 'Regular'): Buffer {
  const unitsPerEm = 1000;
  const glyphs = [new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 600, path: new opentype.Path() }), new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: 300, path: new opentype.Path() })];
  const ink = style === 'Bold' ? 560 : 360;
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789') {
    const p = new opentype.Path();
    p.moveTo(40, 0);
    p.lineTo(40 + ink, 0);
    p.lineTo(40 + ink, 700);
    p.lineTo(40, 700);
    p.close();
    glyphs.push(new opentype.Glyph({ name: `g${ch.charCodeAt(0)}`, unicode: ch.charCodeAt(0), advanceWidth: ink + 80, path: p }));
  }
  const font = new opentype.Font({ familyName: 'Blocky', styleName: style, unitsPerEm, ascender: 800, descender: -200, glyphs, weightClass: style === 'Bold' ? 700 : 400 } as ConstructorParameters<typeof opentype.Font>[0]);
  return Buffer.from(font.toArrayBuffer());
}
