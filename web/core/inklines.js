// Toute écriture d'une rangée est une ligne. La lecture du texte (OCR) rate des lignes : texte barré au stylo, mots
// manuscrits, numéro entouré… Ces écritures n'appartenaient à aucune ligne : on ne pouvait ni cliquer dessus, ni les
// remplacer, et elles restaient sous le texte retapé de la ligne d'au-dessus. Ici, chaque paquet d'encre d'une rangée qui
// n'est sur aucune ligne devient une ligne à part (cases vides, l'encre dans la case). Même règle que Windows (InkLines.cs).
import { Rect } from './geometry.js';
import { toGray } from './imaging.js';
import { allLines, allFields, isModified, newField } from './model.js';
import { pieces } from './layout.js';

export const INK_REV = 1;
const DARK = 150;

/** Ordonnée d'origine du haut de [top, bottom[ si toute la plage est d'un seul morceau de l'image d'origine. */
function base(seq, top, bottom) {
  let pos = 0;
  for (const x of seq) {
    if (top < pos + x.n) {
      if (x.extra || x.gap || (x.x1 ?? 0) > (x.x0 ?? 0) || bottom > pos + x.n) return null;
      return x.y0 + (top - pos);
    }
    pos += x.n;
  }
  return null;
}

function clusters(g, columnXs, top, bottom, nCols) {
  const h = bottom - top;
  const count = new Int32Array(h);
  const perCol = [], minX = [], maxX = [];
  for (let c = 0; c < nCols; c++) {
    const pc = new Int32Array(h), mn = new Int32Array(h).fill(2 ** 31 - 1), mx = new Int32Array(h).fill(-1);
    perCol.push(pc); minX.push(mn); maxX.push(mx);
    const x0 = Math.max(0, Math.ceil(columnXs[c]) + 5), x1 = Math.min(g.w, Math.floor(columnXs[c + 1]) - 5);
    if (x1 - x0 < 6) continue;
    for (let y = 0; y < h; y++) {
      let k = 0, lo = 2 ** 31 - 1, hi = -1;
      const row = (top + y) * g.w;
      for (let x = x0; x < x1; x++) if (g.data[row + x] < DARK) { k++; if (x < lo) lo = x; hi = x; }
      if (k > 0.6 * (x1 - x0)) k = 0; // filet
      pc[y] = k;
      mn[y] = k > 0 ? lo : 2 ** 31 - 1;
      mx[y] = k > 0 ? hi : -1;
      count[y] += k;
    }
  }
  const list = [];
  let s = -1, last = -1;
  const close = () => {
    if (s < 0) return;
    const a = s, b = last + 1;
    s = -1;
    if (b - a < 7) return;
    let ink = 0;
    const inks = [];
    for (let c = 0; c < nCols; c++) {
      let k = 0, lo = 2 ** 31 - 1, hi = -1, yt = -1, yb = -1;
      for (let y = a; y < b; y++) {
        if (perCol[c][y] === 0) continue;
        k += perCol[c][y];
        lo = Math.min(lo, minX[c][y]); hi = Math.max(hi, maxX[c][y]);
        if (yt < 0) yt = y;
        yb = y;
      }
      ink += k;
      inks.push(k >= 12 && hi - lo >= 4 ? Rect.fromEdges(lo, top + yt, hi + 1, top + yb + 1) : Rect.empty());
    }
    if (ink < 30 || inks.every((x) => Rect.isEmpty(x))) return;
    list.push({ top: top + a, bottom: top + b, inks });
  };
  for (let y = 0; y < h; y++) {
    if (count[y] >= 2) {
      // Blanc entre deux lignes d'écriture : plus de 5 px, ou 3 px dès que la ligne en cours fait 12 px.
      if (s >= 0 && (y - last > 5 || (y - last > 3 && last + 1 - s >= 12))) close();
      if (s < 0) s = y;
      last = y;
    }
  }
  close();
  return list;
}

/** La ligne lue est (aux 3/5 au moins) dans le paquet d'encre. */
const inside = (s, top, bottom) => !Rect.isEmpty(s) && Math.min(bottom, s.Y + s.Height) - Math.max(top, s.Y) >= 0.6 * s.Height;

function grow(l, top, bottom, inks) {
  for (const f of l.Cells) {
    f.Box = Rect.fromEdges(f.Box.X, Math.min(f.Box.Y, top - 2), f.Box.X + f.Box.Width, Math.max(f.Box.Y + f.Box.Height, bottom + 2));
    if (f.Column < inks.length && !Rect.isEmpty(inks[f.Column])) f.Ink = Rect.union(f.Ink, inks[f.Column]);
  }
}

/** Hauteur occupée par une ligne : son encre lue, sinon ses cases. */
function span(l) {
  const ink = l.Cells.filter((f) => !Rect.isEmpty(f.Ink)).reduce((a, f) => Rect.union(a, f.Ink), Rect.empty());
  return !Rect.isEmpty(ink) ? ink : l.Cells.reduce((a, f) => Rect.union(a, f.Box), Rect.empty());
}

/** Le paquet est (au moins pour 40 % de sa hauteur) sur les lignes existantes, ensemble, ou sur une case tapée. */
function covered(row, top, bottom) {
  const spans = [];
  for (const l of row.Lines) {
    if (l.Cells.some((f) => isModified(f) && Math.min(bottom, f.Box.Y + f.Box.Height) - Math.max(top, f.Box.Y) >= 0.4 * (bottom - top))) return true;
    const s = span(l);
    if (Rect.isEmpty(s)) continue;
    const a = Math.max(top, s.Y), b = Math.min(bottom, s.Y + s.Height);
    if (b > a) spans.push([a, b]);
  }
  let total = 0, end = -Infinity;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    const s0 = Math.max(a, end);
    if (b > s0) total += b - s0;
    end = Math.max(end, b);
  }
  return total >= 0.4 * (bottom - top);
}

function newLine(t, row, top, bottom, inks, nCols, lo, hi) {
  // Taille du texte : celle des lignes du tableau (médiane), pas la hauteur de l'écriture (souvent plus petite).
  const sizes = t.Rows.flatMap((x) => x.Lines).flatMap((l) => l.Cells).filter((f) => f.FontSize > 0).map((f) => f.FontSize).sort((a, b) => a - b);
  const em = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
  const h = bottom - top;
  const r = t.Rows.indexOf(row);
  let y0 = Math.max(top - Math.max(2, 0.2 * h), t.RowYs[r] + 2);
  let y1 = Math.min(bottom + Math.max(2, 0.2 * h), t.RowYs[r + 1] - 2);
  y0 = Math.max(y0, Math.min(top, lo + 1));
  y1 = Math.min(y1, Math.max(bottom, hi - 1));
  if (y1 - y0 < 6) return null;
  const line = { Kind: 'Article', KindChosenByUser: false, OutsideTable: false, Cells: [], Lot: '', LotManual: false, NoLot: false, ForceLot: false, Extra: 0, ExtraAt: 0 };
  for (let c = 0; c < nCols; c++)
    line.Cells.push(newField({
      Column: c, Ink: inks[c],
      Box: Rect.fromEdges(t.ColumnXs[c] + 2, y0, t.ColumnXs[c + 1] - 2, Math.max(y0 + 1, y1)),
      FontSize: em > 0 ? em : Math.max(6, h / 1.05),
    }));
  return line;
}

function trim(row, line) {
  const box = line.Cells[0].Box, top = box.Y, bottom = box.Y + box.Height;
  const i = row.Lines.indexOf(line);
  if (i > 0)
    for (const f of row.Lines[i - 1].Cells)
      if (f.Box.Y + f.Box.Height > top)
        f.Box = Rect.fromEdges(f.Box.X, f.Box.Y, f.Box.X + f.Box.Width, Math.max(f.Box.Y + 1, Math.max(top, Rect.isEmpty(f.Ink) ? 0 : f.Ink.Y + f.Ink.Height)));
  if (i + 1 < row.Lines.length)
    for (const f of row.Lines[i + 1].Cells)
      if (f.Box.Y < bottom)
        f.Box = Rect.fromEdges(f.Box.X, Math.min(f.Box.Y + f.Box.Height - 1, Math.min(bottom, Rect.isEmpty(f.Ink) ? Infinity : f.Ink.Y)), f.Box.X + f.Box.Width, f.Box.Y + f.Box.Height);
}

/**
 * Écriture sous un clic, dans l'image affichée : le paquet d'encre de la rangée [top, bottom[ qui contient y (à 6 px
 * près), avec l'encre de chaque colonne ; aucun si rien n'est écrit là (même règle que Windows).
 */
export function clusterAt(image, columnXs, top, bottom, y) {
  if (columnXs.length < 2) return null;
  top = Math.max(0, top + 3); bottom = Math.min(image.h, bottom - 3);
  if (bottom - top < 8) return null;
  const dist = (c) => (y < c.top ? c.top - y : y >= c.bottom ? y - c.bottom + 1 : 0);
  const list = clusters(toGray(image), columnXs, top, bottom, columnXs.length - 1).sort((a, b) => dist(a) - dist(b));
  return list.find((c) => y >= c.top - 6 && y < c.bottom + 6) ?? null;
}

/**
 * Écriture cliquée qui n'est sur aucune ligne : une ligne à cet endroit de la rangée r (top, bottom et l'encre de chaque
 * colonne, en coordonnées de la page). Renvoie la ligne, ou null si elle tomberait sur une ligne existante.
 */
export function addInkLineAt(page, t, r, top, bottom, inks) {
  if (r < 0 || r >= t.Rows.length || r + 1 >= t.RowYs.length || t.ColumnXs.length < 2) return null;
  const row = t.Rows[r];
  const at0 = row.Lines.findIndex((l) => span(l).Y > top);
  const prev = at0 < 0 ? row.Lines[row.Lines.length - 1] : at0 > 0 ? row.Lines[at0 - 1] : null;
  const next = at0 < 0 ? null : row.Lines[at0];
  const lo = prev ? span(prev).Y + span(prev).Height : -Infinity, hi = next ? span(next).Y : Infinity;
  const nCols = t.ColumnXs.length - 1;
  inks = [...inks];
  while (inks.length < nCols) inks.push(Rect.empty());
  const line = newLine(t, row, Math.floor(top), Math.ceil(bottom), inks, nCols, lo, hi);
  if (!line) return null;
  const ids = new Set([...allFields(page)].map((f) => f.Id));
  let n = 0;
  for (const f of line.Cells) {
    let id;
    do id = `${page.Id}-c${n++}`; while (ids.has(id));
    ids.add(id);
    f.Id = id;
  }
  if (at0 < 0) row.Lines.push(line); else row.Lines.splice(at0, 0, line);
  trim(row, line);
  return line;
}

/**
 * Écriture cliquée hors des tableaux (titre, note, en-tête…) qui n'est sur aucune ligne : une ligne libre qui la couvre
 * (même règle que Windows).
 */
export function addLooseInkLine(page, ink) {
  const ids = new Set([...allFields(page)].map((f) => f.Id));
  let n = 0, id;
  do id = `${page.Id}-l${n++}`; while (ids.has(id));
  const pad = Math.max(2, 0.2 * ink.Height);
  const line = { Kind: 'Ignoree', KindChosenByUser: false, OutsideTable: true, Cells: [], Lot: '', LotManual: false, NoLot: false, ForceLot: false, Extra: 0, ExtraAt: 0 };
  line.Cells.push(newField({
    Id: id, Column: 0, Ink: ink,
    Box: Rect.fromEdges(ink.X - 2, ink.Y - pad, ink.X + ink.Width + 2, ink.Y + ink.Height + pad),
    FontSize: Math.max(6, ink.Height / 1.05),
  }));
  page.LooseLines.push(line);
  return line;
}

/**
 * Ajoute une ligne pour chaque paquet d'encre des rangées des tableaux à filets qui n'est sur aucune ligne. image : la page
 * telle que lue (hauteur d'origine). Renvoie le nombre de lignes ajoutées.
 */
export function completeInkLines(page, image) {
  const g = toGray(image);
  const seq = (page.Inserts?.length ?? 0) > 0 || [...allLines(page)].some((l) => (l.Extra ?? 0) > 0) ? pieces(page) : null;
  const ids = new Set([...allFields(page)].map((f) => f.Id));
  let added = 0, n = 0;
  for (const t of page.Tables) {
    if (t.HasGrid === false || (t.ColumnXs?.length ?? 0) < 2 || (t.RowYs?.length ?? 0) < 2) continue;
    const nCols = t.ColumnXs.length - 1;
    for (let r = 0; r < t.Rows.length && r + 1 < t.RowYs.length; r++) {
      const row = t.Rows[r];
      if (row.Inserted != null || row.Lines.some((l) => l.Copy || l.Deleted)) continue;
      const top = Math.ceil(t.RowYs[r]) + 4, bottom = Math.floor(t.RowYs[r + 1]) - 4;
      if (bottom - top < 8) continue;
      let shift = 0;
      if (seq) {
        const p = base(seq, top, bottom);
        if (p == null) continue;
        shift = p - top;
      }
      if (top + shift < 0 || bottom + shift > g.h) continue;
      for (const c of clusters(g, t.ColumnXs, top + shift, bottom + shift, nCols).map((k) => ({ top: k.top - shift, bottom: k.bottom - shift, inks: k.inks }))) {
        if (covered(row, c.top, c.bottom)) continue;
        // Bout de lecture (quelques lettres) au milieu de l'écriture : sa ligne prend toute l'écriture.
        const part = row.Lines.find((l) => l.Cells.every((f) => !isModified(f)) && inside(span(l), c.top, c.bottom));
        if (part) {
          grow(part, c.top, c.bottom, c.inks.map((k) => (Rect.isEmpty(k) ? k : { ...k, Y: k.Y - shift })));
          added++;
          continue;
        }
        // Entre l'encre des lignes voisines : jamais par-dessus (chaque ligne efface ce qui est à elle).
        const at0 = row.Lines.findIndex((l) => span(l).Y > c.top);
        const prev = at0 < 0 ? row.Lines[row.Lines.length - 1] : at0 > 0 ? row.Lines[at0 - 1] : null;
        const next = at0 < 0 ? null : row.Lines[at0];
        const lo = prev ? span(prev).Y + span(prev).Height : -Infinity, hi = next ? span(next).Y : Infinity;
        const line = newLine(t, row, c.top, c.bottom, c.inks.map((k) => (Rect.isEmpty(k) ? k : { ...k, Y: k.Y - shift })), nCols, lo, hi);
        if (!line) continue;
        for (const f of line.Cells) {
          let id;
          do id = `${page.Id}-e${n++}`; while (ids.has(id));
          ids.add(id);
          f.Id = id;
        }
        if (at0 < 0) row.Lines.push(line); else row.Lines.splice(at0, 0, line);
        trim(row, line);
        added++;
      }
    }
  }
  return added;
}
