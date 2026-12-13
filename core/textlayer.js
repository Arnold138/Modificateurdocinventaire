// Calque de texte des PDF exportés : le texte de chaque case (imprimé, corrigé ou tapé) et les numéros de lot, placés là
// où ils sont sur l'image, pour que le texte se sélectionne, se copie et se recherche dans un lecteur PDF.
// Portage identique dans Export/TextLayer.cs.

import { viewOf, mapY } from './arrange.js';
import { baseBox } from './layout.js';
import { isModified } from './model.js';
import { pageToSource } from './exports.js';
import { Rect } from './geometry.js';

/**
 * Morceaux { Text, X, Y, W, H } (pixels) de la page k telle qu'exportée. typed(line, f) place le texte d'une case
 * modifiée comme au dessin (lignes, en coordonnées de sa page).
 */
export function textItems(project, plan, k, typed) {
  const view = viewOf(project, plan, k);
  const items = [];
  const add = (line, f, dx, dy) => {
    if (f.Text.trim().length === 0) return;
    // Texte imprimé non retouché : exactement là où est l'encre.
    if (!isModified(f) && !Rect.isEmpty(f.Ink)) { items.push({ Text: f.Text.trim(), X: f.Ink.X + dx, Y: f.Ink.Y + dy, W: f.Ink.Width, H: f.Ink.Height }); return; }
    for (const t of typed(line, f)) if (t.Text.trim().length > 0) items.push({ ...t, Text: t.Text.trim(), X: t.X + dx, Y: t.Y + dy });
  };
  for (const vl of view.lines) {
    if (vl.line.Deleted) continue;
    for (const c of vl.cells) add(vl.line, c.f, c.dx, c.dy);
    const lot = (vl.line.Lot ?? '').trim();
    if (vl.lotBox && lot.length > 0) {
      const b = vl.lotBox, w = Math.min(b.Width, lot.length * 0.5 * b.Height);
      items.push({ Text: lot, X: b.X + (b.Width - w) / 2, Y: b.Y, W: w, H: b.Height });
    }
  }
  const page = project.Pages[k];
  if (!page.EndLots)
    for (const line of page.LooseLines ?? []) {
      if (line.Deleted || line.Cells.length === 0) continue;
      const anchor = Math.floor(Rect.cy(baseBox(line, line.Cells[0])));
      const my = mapY(plan.pages[k], anchor);
      if (my === null) continue;
      for (const f of line.Cells) add(line, f, 0, my - anchor);
    }
  return ordered(items);
}

/** Ordre de lecture : de haut en bas, et de gauche à droite sur une même ligne. */
export function ordered(items) {
  const byY = [...items].sort((a, b) => (a.Y + a.H / 2) - (b.Y + b.H / 2) || a.X - b.X);
  const out = [];
  for (let i = 0; i < byY.length;) {
    const c = byY[i].Y + byY[i].H / 2, tol = byY[i].H / 2;
    let j = i + 1;
    while (j < byY.length && byY[j].Y + byY[j].H / 2 - c < Math.min(tol, byY[j].H / 2)) j++;
    out.push(...byY.slice(i, j).sort((a, b) => a.X - b.X));
    i = j;
  }
  return out;
}

/** Les morceaux placés sur la photo d'origine (page qui garde sa forme) : boîte englobante des coins. */
export function onSource(items, page, w, h) {
  const forward = pageToSource(page, w, h);
  return items.map((t) => {
    const c = [forward(t.X, t.Y), forward(t.X + t.W, t.Y), forward(t.X + t.W, t.Y + t.H), forward(t.X, t.Y + t.H)];
    const x0 = Math.min(...c.map((p) => p.X)), x1 = Math.max(...c.map((p) => p.X));
    const y0 = Math.min(...c.map((p) => p.Y)), y1 = Math.max(...c.map((p) => p.Y));
    return { ...t, X: x0, Y: y0, W: x1 - x0, H: y1 - y0 };
  });
}
