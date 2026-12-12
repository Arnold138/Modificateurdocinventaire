// Banc d'essai : des centaines de manipulations comme à l'écran (lignes ajoutées, séparées, dupliquées, supprimées, texte
// tapé sur plusieurs lignes, mots ajoutés et enlevés, montants, lots, lots 0, rangées et lignes déplacées, lignes TOTAL…),
// avec contrôle de la mise en page après chaque pas. La liste des manipulations est enregistrée (ops.json) pour que la
// version Windows rejoue exactement la même (RetoucheInventaire.Core.Tests stress-replay) : le .txt et les pages doivent
// être identiques à l'octet près.
//
//   node web/tests/stress.mjs <projet.json> <dossier des images p1.pgm…> <dossier de sortie> [nombre] [graine]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { raster } from '../core/imaging.js';
import { upgradePage, firstText, isModified } from '../core/model.js';
import { buildTxt } from '../core/exports.js';
import {
  objectLines, lotsActive, setLot, resyncLots, addLot, createEmptyLots, fillLotsAutomatically, snapshotSort, numberLots, isZeroLot,
  hasLotCell, itemTable, addLotHere, rowOrder, moveToRow, lotTables, setLotTables, defaultLotChoice, columnWidth, numberBox,
} from '../core/lots.js';
import { drawLotColumns, framedRows, frames, frameToggles, closeTables } from '../core/lotcolumn.js';
import { setExtra, stretch, extraFor, baseHeight, tallExtra, toBase, baseToPage } from '../core/layout.js';
import { addBlankPage, blankBase, canBeModel, addColumn, removeColumn, canAddColumn, canRemoveColumn, addedTable, addRows } from '../core/addpage.js';
import { planArrangement, composePage, unitCrop, viewOf, syncEndPages, lotKey, compareKeys } from '../core/arrange.js';
import { recomputeTotals } from '../core/totals.js';
import {
  copyLine, addBlankLine, splitAt, splitBelow, splitTypedText, removeAddedRow, canCopyLine, canSplit, canSplitBelow,
  addedRowOf, locate, addTotalLine, trimRow, untrimRow, trimsOf, rowTrimOf, compactRow, canCompact, rowGaps, setGap, autoCompactMoved,
} from '../core/rows.js';

const [projectPath, imagesDir, outDir, countArg, seedArg] = process.argv.slice(2);
const COUNT = Number(countArg ?? 600), SEED = Number(seedArg ?? 7);

export function readPgm(path) {
  const raw = readFileSync(path);
  const b = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
  let pos = 0;
  const token = () => {
    while (/\s/.test(String.fromCharCode(b[pos]))) pos++;
    const s = pos;
    while (!/\s/.test(String.fromCharCode(b[pos]))) pos++;
    return String.fromCharCode(...b.subarray(s, pos));
  };
  token(); const w = +token(), h = +token(); token(); pos++;
  return raster(w, h, 1, new Uint8ClampedArray(b.subarray(pos, pos + w * h)));
}
const writePgm = (path, img) => {
  const g = new Uint8Array(img.w * img.h);
  for (let i = 0, j = 0; i < g.length; i++, j += img.ch) g[i] = img.data[j];
  writeFileSync(path, Buffer.concat([Buffer.from(`P5\n${img.w} ${img.h}\n255\n`), Buffer.from(g)]));
};

// ---------- État ----------

const project = JSON.parse(readFileSync(projectPath, 'utf8'));
for (const p of project.Pages) upgradePage(p);
const images = new Map(project.Pages.map((p, k) => [p.Id, readPgm(join(imagesDir, `p${k + 1}.pgm`))]));
const baseH = new Map(project.Pages.map((p) => [p.Id, baseHeight(p)]));
// Pages ajoutées : image de la source du modèle, redessinée vierge (comme restoreFlat dans l'application).
const raw = new Map(images);
const imageOf = (pg) => (pg.Added ? blankBase(raw.get(pg.Id), pg) : images.get(pg.Id));

let rnd = SEED >>> 0;
const random = () => { rnd = (rnd + 0x6d2b79f5) >>> 0; let t = rnd; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (a) => a[Math.floor(random() * a.length)];
const chance = (p) => random() < p;

const pages = () => project.Pages;
const gridTable = (t) => t.HasGrid !== false && t.RowYs?.length >= 2 && t.ColumnXs?.length >= 2;

/** Lignes visibles des pages normales : { p, ti, o, i, page, table, row, line } (o : rang dans l'ordre affiché). */
function targets(filter = () => true) {
  const out = [];
  pages().forEach((page, p) => {
    if (page.EndLots) return;
    page.Tables.forEach((table, ti) => {
      if (!gridTable(table)) return;
      rowOrder(table).forEach((r, o) => {
        if (r + 1 >= table.RowYs.length) return;
        table.Rows[r].Lines.forEach((line, i) => { const x = { p, ti, o, i, page, table, row: table.Rows[r], r, line }; if (filter(x)) out.push(x); });
      });
    });
  });
  return out;
}
const resolve = (t) => {
  const page = pages()[t.p], table = page.Tables[t.ti], r = rowOrder(table)[t.o];
  return { page, table, r, row: table.Rows[r], line: table.Rows[r].Lines[t.i] };
};
const ref = (x) => ({ p: x.p, ti: x.ti, o: x.o, i: x.i });

// Comme l'écran : après chaque action, cases de lot, mise en page (pages « lots de fin »), totaux.
const extraOf = (line) => Math.max(0, tallExtra(line), ...line.Cells.filter((f) => f.Text.includes('\n') && !f.Locked)
  .map((f) => extraFor(line, f, f.Text.split('\n').length, f.FontSize)));
function after() {
  resyncLots(project);
  syncEndPages(project);
  let plan = planArrangement(project);
  // Comme l'application : lignes rangées ou déplacées resserrées une fois.
  if (autoCompactMoved(plan)) plan = planArrangement(project);
  recomputeTotals(project, plan);
  return plan;
}

// ---------- Manipulations ----------

let tokenN = 0;
const word = () => `mot${++tokenN}`;
const live = new Set(); // mots tapés qui doivent rester dans le projet

const ACTIONS = {
  // Texte tapé sur plusieurs lignes (Entrée) dans la désignation : la rangée grandit.
  type(t, a) {
    const { page, line } = resolve(t);
    const f = line.Cells[0];
    f.Text = f.Text + a.lines.map((w) => '\n' + w).join('');
    setExtra(page, line, extraOf(line));
  },
  addWord(t, a) {
    const { page, line } = resolve(t);
    line.Cells[0].Text = line.Cells[0].Text.replace(/\s*$/, '') + ' ' + a.w;
    setExtra(page, line, extraOf(line));
  },
  removeWord(t, a) {
    const { page, line } = resolve(t);
    line.Cells[0].Text = line.Cells[0].Text.replace(new RegExp(`(?<![A-Za-z0-9_])${a.w}(?![A-Za-z0-9_])`, 'g'), '').replace(/ {2,}/g, ' ').replace(/\n\s*\n/g, '\n').trim();
    setExtra(page, line, extraOf(line));
  },
  value(t, a) { const { line } = resolve(t); const c = line.Cells[a.c]; if (c) c.Text = a.v; },
  typed(t, a) {
    const { page, line } = resolve(t);
    if (canCopyLine(page, line)) trimRow(page, line);
    const show = splitTypedText(page, line, a.from);
    if (show) { setExtra(page, line, extraOf(line)); setExtra(page, show, extraOf(show)); }
  },
  split(t) {
    const { page, line } = resolve(t);
    const at = locate(page, line), prev = at && at.i > 0 ? at.row.Lines[at.i - 1] : null;
    if (splitAt(page, line) && prev) { trimRow(page, prev); trimRow(page, line); }
  },
  splitBelow(t) {
    const { page, line } = resolve(t);
    const at = locate(page, line), next = at?.row.Lines[at.i + 1] ?? null;
    if (splitBelow(page, line) && next) { trimRow(page, line); trimRow(page, next); }
  },
  copy(t) {
    const { page, line } = resolve(t);
    if (canCopyLine(page, line)) trimRow(page, line);
    const c = copyLine(page, line);
    if (c) setExtra(page, c, extraOf(c));
  },
  blank(t, a) {
    const { page, line } = resolve(t);
    if (canCopyLine(page, line)) trimRow(page, line);
    const b = addBlankLine(page, line, a.above);
    if (b && a.text) b.Cells[0].Text = a.text;
    return b;
  },
  removeAdded(t) { const { page, line } = resolve(t); removeAddedRow(page, line); },
  // Page ajoutée : vierge sur le modèle de la page de la ligne, placée en `at`.
  addPage(t, a) {
    const model = pages()[t.p];
    const pg = addBlankPage(project, model, a.at, raw.get(model.Id), a.id, !!a.empty);
    if (pg) { raw.set(pg.Id, raw.get(model.Id)); baseH.set(pg.Id, baseHeight(pg)); }
    return pg;
  },
  // « Ajouter des lignes » : n rangées vierges ; la suite sur une page blanche si la page est pleine.
  addRows(t, a) {
    const { page, line } = resolve(t);
    const H0 = page.Height, base = baseHeight(page);
    const res = addRows(project, page, line, a.n, { above: a.above, img: raw.get(page.Id), id: a.id });
    for (const pg of res.pages) { raw.set(pg.Id, raw.get(page.Id)); baseH.set(pg.Id, baseHeight(pg)); }
    lastRows = { want: a.n, res, grew: res.pages.length > 0 }; // jamais sur une autre page (la page peut s'allonger)
    return res;
  },
  removePage(t) { if (pages()[t.p]?.Added) pages().splice(t.p, 1); },
  fill(t, a) { const { line } = resolve(t); line.Cells[0].Text = `1 objet ${a.w}`; line.Cells.slice(1).forEach((c, i) => { c.Text = a.v[i] ?? ''; }); },
  addCol(t, a) { const { page, table } = resolve(t); addColumn(page, table, a.c); },
  removeCol(t, a) { const { page, table } = resolve(t); removeColumn(page, table, a.k); },
  taller(t) { const { page, line } = resolve(t); line.Tall = (line.Tall ?? 0) + 1; setExtra(page, line, extraOf(line)); },
  shorter(t) { const { page, line } = resolve(t); line.Tall = Math.max(0, (line.Tall ?? 0) - 1); setExtra(page, line, extraOf(line)); },
  del(t) { resolve(t).line.Deleted = true; },
  addLotHere(t) { const { table, line } = resolve(t); addLotHere(project, table, line); },
  sortLots(t, a) { project.SortLots = a.on; if (a.on) snapshotSort(project); },
  moveLot(t, a) { resolve(t).line.MoveTo = { Page: pages()[a.page].Id, Where: a.where, Anchor: a.anchor ? resolve(a.anchor).line.Cells[0].Id : '' }; },
  unmoveLot(t) { delete resolve(t).line.MoveTo; },
  align(t, a) { const { line } = resolve(t); delete line.LotPos; if (a.v) line.LotAlign = a.v; else delete line.LotAlign; },
  frameToggle(t, a) { for (const r of a.rows) resolve(t).table.Rows[r].LotFrame = a.on; },
  restore(t) { resolve(t).line.Deleted = false; },
  lot(t, a) { setLot(project, resolve(t).line, a.v); },
  addLot(t) { addLot(project, resolve(t).line); },
  sync(t, a) { fillLotsAutomatically(project, a.page === null ? null : [pages()[a.page]]); },
  // Comme le bouton « Synchroniser » de l'application : remplit puis range les lignes par numéro (et le garde).
  syncApp(t, a) { fillLotsAutomatically(project, a.page === null ? null : [pages()[a.page]]); project.SortLots = true; snapshotSort(project); },
  // Comme la poignée ⋮⋮ d'une rangée à l'écran (Modifier) : lignes triées → posée à la main, sinon ordre des rangées.
  dragRow(t, a) {
    const { page, table } = resolve(t);
    const from = rowOrder(table)[t.o];
    const numbered = table.Rows[from].Lines.filter((l) => hasLotCell(l) && (l.Lot ?? '').trim() && !isZeroLot(l));
    if (project.SortLots && numbered.length) return moveToRow(page, table, numbered, a.before, from);
    const order = rowOrder(table).filter((r) => r !== from);
    order.splice(a.before === null ? order.length : order.indexOf(a.before), 0, from);
    table.RowOrder = order;
  },
  // Comme la poignée ⋮⋮ d'une ligne rangée ou déplacée : posée dans le tableau où elle s'affiche, avant la rangée choisie.
  dragUnit(t, a) {
    const line = resolve(t).line;
    const u = planArrangement(project).moving.find((x) => (x.kind === 'sort' || x.kind === 'move') && x.lines.includes(line));
    if (!u) return;
    moveToRow(u.dest.page, u.dest.table, u.lines.filter((l) => hasLotCell(l) && !isZeroLot(l)), a.before);
  },
  number() { numberLots(project, 1); },
  trim(t) { const { page, line } = resolve(t); compactRow(page, line); },
  // Poignée ↕ d'un écart (Modifier) : l'écart k de la rangée réglé à `want` pixels.
  gap(t, a) { const { page, line } = resolve(t); const g = rowGaps(page, line)[a.k]; if (g) setGap(page, g.line, g.key, a.want); },
  // Numéro glissé à la souris dans sa case (0 en haut … 100 en bas), ou remis en haut (null).
  lotPos(t, a) { const { line } = resolve(t); if (a.v === null) delete line.LotPos; else line.LotPos = a.v; },
  untrim(t) { const { page, line } = resolve(t); untrimRow(page, line); },
  moveRow(t, a) {
    const { table } = resolve(t);
    const order = rowOrder(table), from = order[t.o];
    const rest = order.filter((r) => r !== from);
    rest.splice(Math.min(a.to, rest.length), 0, from);
    table.RowOrder = rest;
  },
  moveLine(t, a) {
    const { page, table, line } = resolve(t);
    const at = locate(page, line);
    const order0 = rowOrder(table), target = a.to < order0.length ? table.Rows[order0[a.to]] : null;
    const prev = at.i > 0 ? at.row.Lines[at.i - 1] : null;
    if (prev) splitAt(page, line);
    const own = locate(page, line), next = own.row.Lines[own.i + 1] ?? null;
    if (next) splitBelow(page, line);
    for (const l of [prev, line, next]) if (l) trimRow(page, l);
    const from = table.Rows.findIndex((r) => r.Lines.includes(line)), to = target ? table.Rows.indexOf(target) : -1;
    if (to !== from) {
      const order = rowOrder(table).filter((r) => r !== from);
      order.splice(to < 0 ? order.length : order.indexOf(to), 0, from);
      table.RowOrder = order;
    }
  },
  placeZero(t, a) {
    const { page, table, line } = resolve(t);
    const order = rowOrder(table), anchorRow = table.Rows[order[Math.min(a.to, order.length - 1)]];
    const anchor = anchorRow.Lines.find((l) => l.Cells[0]?.Id);
    if (anchor) line.EndAt = { Page: page.Id, Line: anchor.Cells[0].Id };
  },
  total(t, a) {
    const { page, line } = resolve(t);
    trimRow(page, line);
    addTotalLine(page, line, { Mode: a.mode, Pages: a.mode === 'pages' ? [pages()[0].Id] : [], Auto: true, Bold: a.bold });
  },
  endMode(t, a) { project.EndLots = a.page ? { Mode: 'page', AfterId: pages()[a.after].Id } : { Mode: 'last', AfterId: null }; },
};

// ---------- Choix d'une manipulation (aléatoire, reproductible) ----------

const hasText = (x) => !x.line.Deleted && firstText(x.line).length > 0;
const addedRow = (x) => !!addedRowOf(x.page, x.line);
let added = 0;

let pageN = 0;
let lastRows = null;
/** Pages ajoutées : ajouter, retirer, remplir, lignes, colonnes, hauteur. */
function chooseAdded() {
  const q = random();
  const onAdded = targets((x) => !!x.page.Added && !x.line.Deleted && !x.line.Cells[0]?.Locked);
  if (!onAdded.length || q < 0.10) {
    const x = pick(targets((y) => canBeModel(y.page) && y.i === 0));
    return x && ['addPage', x, { at: Math.floor(random() * (pages().length + 1)), id: `aj${++pageN}`, empty: chance(0.5) }];
  }
  if (q < 0.17) { const x = pick(onAdded); return x && ['removePage', x, {}]; }
  if (q < 0.27) {
    const x = pick(onAdded.filter((y) => canCopyLine(y.page, y.line)));
    return x && ['addRows', x, { n: pick([1, 3, 5, 10, 15]), above: chance(0.2) && x.o > 0, id: `ln${++pageN}` }];
  }
  if (q < 0.42) {
    const x = pick(onAdded.filter((y) => !firstText(y.line) && addedTable(y.page, y.table)));
    return x && ['fill', x, { w: word(), v: Array.from({ length: Math.max(0, x.line.Cells.length - 1) }, () => pick(['10', '250', '1 500', 'mémoire', ''])) }];
  }
  if (q < 0.57) { const x = pick(onAdded.filter((y) => canCopyLine(y.page, y.line))); return x && ['blank', x, { above: chance(0.4) && x.o > 0, text: chance(0.3) ? `ajout ${word()}` : '' }]; }
  if (q < 0.69) {
    const x = pick(onAdded.filter((y) => addedTable(y.page, y.table)));
    const cs = x ? x.table.ColumnXs.map((_, c) => c).filter((c) => canAddColumn(x.page, x.table, c)) : [];
    return cs.length && ['addCol', x, { c: pick(cs) }];
  }
  if (q < 0.79) {
    const x = pick(onAdded.filter((y) => addedTable(y.page, y.table)));
    const ks = x ? x.table.ColumnXs.map((_, k) => k).filter((k) => canRemoveColumn(x.page, x.table, k)) : [];
    return ks.length && ['removeCol', x, { k: pick(ks) }];
  }
  if (q < 0.88) { const x = pick(onAdded.filter((y) => addedTable(y.page, y.table) && y.r >= y.page.Added.Tables[y.ti].Head)); return x && ['taller', x, {}]; }
  if (q < 0.94) { const x = pick(onAdded.filter((y) => (y.line.Tall ?? 0) > 0)); return x && ['shorter', x, {}]; }
  const x = pick(onAdded.filter(addedRow)); return x && ['removeAdded', x, {}];
}

// Manipulations de l'application (APP=1) : Synchroniser, numéros tapés, poignées ⋮⋮, Déplacer ce lot.
let lastPlan = null;
function chooseApp() {
  const all = targets(hasText);
  const objs = targets((x) => hasText(x) && hasLotCell(x.line) && !x.table.LotsOff);
  const q = random();
  if (q < 0.06) { const x = pick(all.filter((y) => rowGaps(y.page, y.line).length)); if (!x) return null; const gs = rowGaps(x.page, x.line); const k = Math.floor(random() * gs.length); return ['gap', x, { k, want: Math.max(0, gs[k].h + Math.floor(random() * 120) - 70) }]; }
  if (q < 0.09) { const x = pick(objs); return x && ['lotPos', x, { v: chance(0.15) ? null : Math.floor(random() * 101) }]; }
  if (q < 0.11) { const x = pick(all.filter((y) => canCompact(y.page, y.line))); if (x) return ['trim', x, {}]; }
  if (q < 0.12) { const x = pick(all.filter((y) => trimsOf(y.page, y.line).length)); if (x) return ['untrim', x, {}]; }
  if (q < 0.18) return ['syncApp', all[0], { page: chance(0.3) ? pick(all).p : null }];
  if (q < 0.45) { const x = pick(objs); return x && ['lot', x, { v: chance(0.05) ? '0' : chance(0.1) ? pick(['VGG', '?']) : chance(0.5) ? pick(['1', '2', '2', '3', '5']) : String(1 + Math.floor(random() * 150)) }]; }
  if (q < 0.65) {
    const x = pick(all); if (!x) return null;
    const order = rowOrder(x.table), before = chance(0.15) ? null : order[Math.floor(random() * order.length)];
    // Comme l'écran : lâchée sur elle-même ou juste sous elle, la rangée ne bouge pas (rien n'est envoyé).
    if (before === order[x.o] || before === (order[x.o + 1] ?? null)) return null;
    return ['dragRow', x, { before }];
  }
  if (q < 0.85) {
    const us = (lastPlan?.moving ?? []).filter((u) => u.kind === 'sort' || u.kind === 'move');
    const u = pick(us); if (!u) return null;
    const x = targets((y) => y.line === u.object)[0]; if (!x) return null;
    const order = rowOrder(u.dest.table);
    return ['dragUnit', x, { before: chance(0.15) ? null : order[Math.floor(random() * order.length)] }];
  }
  if (q < 0.95) {
    const x = pick(objs.filter((y) => !isZeroLot(y.line)));
    const dest = pick(pages().filter((pg) => !pg.EndLots && pg.Tables.some((t) => t.Rows.some((rw) => rw.Lines.some(hasLotCell)))));
    return x && dest && ['moveLot', x, { page: pages().indexOf(dest), where: 'order', anchor: null }];
  }
  const x = pick(all.filter((y) => y.line.MoveTo)); return x && ['unmoveLot', x, {}];
}

/**
 * Profil « client » (PROFIL=client) : ce qui est fait sur un vrai inventaire. Beaucoup de texte ajouté sous les objets
 * (5 à 8 lignes de description), des numéros de lot tapés, des lots et des lignes déplacés, des lots 0.
 */
function chooseClient() {
  const r = random();
  const all = targets(hasText);
  if (!all.length) return null;
  const objs = targets((x) => hasText(x) && hasLotCell(x.line) && !x.table.LotsOff);
  const lines = (n) => Array.from({ length: n }, () => `${word()} description ajoutée à la main sur cet objet`);
  if (r < 0.30) { const x = pick((objs.length ? objs : all).filter((y) => canCopyLine(y.page, y.line))); return x && ['type', x, { lines: lines(process.env.ENORME ? 20 + Math.floor(random() * 40) : 5 + Math.floor(random() * 4)) }]; }
  if (r < 0.36) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); return x && ['type', x, { lines: lines(1 + Math.floor(random() * 3)) }]; }
  if (r < 0.48) { const x = pick(objs); return x && ['lot', x, { v: chance(0.2) ? '0' : chance(0.1) ? '' : chance(0.1) ? `${1 + Math.floor(random() * 60)} bis` : String(1 + Math.floor(random() * 300)) }]; }
  if (r < 0.54) { const x = pick(all.filter((y) => !hasLotCell(y.line) && !y.table.LotsOff && y.line.Kind === 'Article')); return x && ['addLot', x, {}]; }
  if (r < 0.59) return ['sync', all[0], { page: chance(0.5) ? all[Math.floor(random() * all.length)].p : null }];
  if (r < 0.69) { const x = pick(all); return x && ['moveRow', x, { to: Math.floor(random() * rowOrder(x.table).length) }]; }
  if (r < 0.76) { const x = pick(all.filter((y) => y.row.Lines.filter((l) => firstText(l)).length > 1)); return x && ['moveLine', x, { to: Math.floor(random() * rowOrder(x.table).length) }]; }
  if (r < 0.81) { const x = pick(objs.filter((y) => isZeroLot(y.line))); return x && ['placeZero', x, { to: Math.floor(random() * rowOrder(x.table).length) }]; }
  if (r < 0.80) { const x = pick(all.filter((y) => y.i > 0 && canCopyLine(y.page, y.line))); return x && ['blank', x, { above: chance(0.4), text: chance(0.8) ? `ajout ${word()}` : '' }]; }
  // Vidéo 3 : beaucoup de lignes d'un coup (1 à 100), puis on écrit dedans.
  if (r < 0.815 && process.env.CENT) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); return x && ['addRows', x, { n: pick([1, 5, 10, 50, 100]), above: chance(0.15) && x.o > 0, id: `cent${++pageN}` }]; }
  if (r < 0.84 && process.env.CENT) {
    const x = pick(targets((y) => !firstText(y.line) && !y.line.Deleted && y.line.Kind === 'Article' && y.line.Cells.length > 1 && (y.row.Inserted || y.page.Added)));
    return x && ['fill', x, { w: word(), v: Array.from({ length: x.line.Cells.length - 1 }, () => pick(['10', '250', '1 500', ''])) }];
  }
  if (r < 0.82) { const x = pick(all.filter((y) => canSplit(y.page, y.line))); return x && ['split', x, {}]; }
  if (r < 0.86) { const x = pick(all.filter((y) => y.line.Cells[0].Text.includes('\n') && canCopyLine(y.page, y.line))); return x && ['typed', x, { from: 1 + Math.floor(random() * (x.line.Cells[0].Text.split('\n').length - 1)) }]; }
  if (r < 0.90) {
    const xs = all.filter((y) => /mot\d+/.test(y.line.Cells[0].Text));
    const x = pick(xs);
    return x && ['removeWord', x, { w: pick(x.line.Cells[0].Text.match(/mot\d+/g)) }];
  }
  return null;
}

/**
 * Profil « Clergerie » (PROFIL=clergerie) : le travail d'un client dans un gros bloc de lignes (une seule rangée de
 * beaucoup de lignes) : lignes manuscrites ajoutées ligne par ligne et écrites, petites cases de lot posées ligne par
 * ligne, numéros tapés, place du numéro dans sa case, Synchroniser, plusieurs lignes d'un coup, texte long.
 */
function chooseClergerie() {
  const all = targets(hasText);
  if (!all.length) return null;
  // Lignes des plus grosses rangées (blocs) en priorité.
  const big = targets((x) => !x.line.Deleted && x.row.Lines.length >= 3);
  const inBlock = big.length && chance(0.8) ? big : targets((x) => !x.line.Deleted);
  const r = random();
  if (r < 0.22) { const x = pick(inBlock.filter((y) => canCopyLine(y.page, y.line))); return x && ['blank', x, { above: chance(0.2), text: chance(0.85) ? `ajout ${word()} manuscrit` : '' }]; }
  if (r < 0.38) { const x = pick(inBlock.filter((y) => !hasLotCell(y.line) && itemTable(y.table) && y.line.Kind !== 'EnTete')); return x && ['addLotHere', x, {}]; }
  if (r < 0.55) { const x = pick(inBlock.filter((y) => hasLotCell(y.line))); return x && ['lot', x, { v: chance(0.1) ? '' : String(1 + Math.floor(random() * 80)) }]; }
  if (r < 0.62) { const x = pick(inBlock.filter((y) => hasLotCell(y.line))); return x && ['align', x, { v: pick(['Middle', 'Bottom', null]) }]; }
  if (r < 0.68) { const x = pick(inBlock.filter((y) => hasLotCell(y.line))); return x && ['lotPos', x, { v: chance(0.2) ? null : Math.floor(random() * 101) }]; }
  if (r < 0.72) return ['syncApp', all[0], { page: chance(0.5) ? pick(all).p : null }];
  if (r < 0.75) { const x = pick(inBlock.filter((y) => canCopyLine(y.page, y.line))); return x && ['addRows', x, { n: pick([1, 3, 5, 10]), above: chance(0.15) && x.o > 0, id: `cl${++pageN}` }]; }
  if (r < 0.80) { const x = pick(inBlock.filter((y) => canCopyLine(y.page, y.line))); return x && ['type', x, { lines: Array.from({ length: 1 + Math.floor(random() * 3) }, () => `${word()} précision écrite à la main`) }]; }
  if (r < 0.84) { const x = pick(inBlock.filter((y) => canSplit(y.page, y.line))); return x && ['split', x, {}]; }
  if (r < 0.87) { const x = pick(inBlock.filter((y) => hasLotCell(y.line))); return x && ['del', x, {}]; }
  if (r < 0.89) { const x = pick(targets((y) => y.line.Deleted)); return x && ['restore', x, {}]; }
  if (r < 0.92) { const x = pick(inBlock.filter(addedRow)); return x && ['removeAdded', x, {}]; }
  if (r < 0.95) { const x = pick(inBlock.filter((y) => y.line.Cells.length > 1)); return x && ['value', x, { c: 1 + Math.floor(random() * (x.line.Cells.length - 1)), v: pick(['10', '250', 'mémoire', '']) }]; }
  if (r < 0.97) { const x = pick(inBlock.filter((y) => canCopyLine(y.page, y.line))); return x && ['copy', x, {}]; }
  return ['sync', all[0], { page: null }];
}

function choose() {
  if (process.env.PROFIL === 'clergerie' && random() < 0.85) { const c = chooseClergerie(); if (c) return c; }
  if (process.env.PROFIL === 'client' && random() < 0.6) { const c = chooseClient(); if (c) return c; }
  if (process.env.APP && chance(0.4)) return chooseApp();
  if (!process.env.NOADDED && random() < Number(process.env.ADDED ?? 0.25)) return chooseAdded();
  const r = random();
  const all = targets(hasText);
  if (!all.length) return null;
  const objs = targets((x) => hasText(x) && hasLotCell(x.line) && !x.table.LotsOff);
  if ((r >= 0.775 && r < 0.80 && chance(MOVE)) || (process.env.MOVE && chance(0.3))) {
    if (chance(0.25)) { const x = pick(all.filter((y) => y.line.MoveTo)); if (x) return ['unmoveLot', x, {}]; }
    const x = pick(objs.filter((y) => !isZeroLot(y.line)));
    const dest = pick(pages().filter((pg) => !pg.EndLots && pg.Tables.some((t) => t.Rows.some((rw) => rw.Lines.some(hasLotCell)))));
    if (x && dest) {
      const where = pick(['start', 'end', 'after', 'order', 'order']);
      const anchors = all.filter((y) => y.page === dest && hasLotCell(y.line) && y.line !== x.line && y.line.Cells[0]?.Id);
      const an = where === 'after' && anchors.length ? pick(anchors) : null;
      return ['moveLot', x, { page: pages().indexOf(dest), where, anchor: an ? ref(an) : null }];
    }
  }
  if (r < 0.10) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); const lines = Array.from({ length: 1 + Math.floor(random() * 4) }, word); return x && ['type', x, { lines }]; }
  if (r < 0.17) { const x = pick(all); return x && ['addWord', x, { w: word() }]; }
  if (r < 0.21) {
    const xs = all.filter((y) => /mot\d+/.test(y.line.Cells[0].Text));
    const x = pick(xs);
    return x && ['removeWord', x, { w: pick(x.line.Cells[0].Text.match(/mot\d+/g)) }];
  }
  if (r < 0.26) { const x = pick(all.filter((y) => y.line.Cells.length > 1)); return x && ['value', x, { c: 1 + Math.floor(random() * (x.line.Cells.length - 1)), v: pick(['10', '250', '1 500', '15 000', 'mémoire', '']) }]; }
  if (r < 0.34) { const x = pick(all.filter((y) => y.line.Cells[0].Text.includes('\n') && canCopyLine(y.page, y.line))); return x && ['typed', x, { from: 1 + Math.floor(random() * (x.line.Cells[0].Text.split('\n').length - 1)) }]; }
  if (r < 0.40) { const x = pick(all.filter((y) => canSplit(y.page, y.line))); return x && ['split', x, {}]; }
  if (r < 0.46) { const x = pick(all.filter((y) => canSplitBelow(y.page, y.line))); return x && ['splitBelow', x, {}]; }
  if (r < 0.54) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); return x && ['copy', x, {}]; }
  if (r < 0.63) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); return x && ['blank', x, { above: chance(0.4) && x.o > 0, text: chance(0.7) ? `ajout ${word()}` : '' }]; }
  if (r < 0.66) { const x = pick(all.filter(addedRow)); return x && ['removeAdded', x, {}]; }
  if (r < 0.69) { const x = pick(objs); return x && ['del', x, {}]; }
  if (r < 0.71) { const x = pick(targets((y) => y.line.Deleted)); return x && ['restore', x, {}]; }
  if (r < 0.77) { const x = pick(objs); return x && ['lot', x, { v: chance(0.2) ? '0' : chance(0.15) ? '' : chance(0.15) ? pick(['VGG', '?', 'VGG', '12bis']) : chance(0.3) ? pick(['1', '1', '2', '3']) : String(1 + Math.floor(random() * 300)) }]; }
  if (r < 0.775) return ['sortLots', all[0], { on: !project.SortLots }];

  if (r < 0.78) { const x = pick(all.filter((y) => !hasLotCell(y.line) && !y.table.LotsOff && y.line.Kind === 'Article')); return x && ['addLot', x, {}]; }
  if (r < 0.79) { const x = pick(all.filter((y) => !hasLotCell(y.line) && itemTable(y.table) && (y.line.Kind === 'Article' || y.line.Kind === 'Titre'))); return x && ['addLotHere', x, {}]; }
  if (r < 0.83) return ['sync', all[0], { page: chance(0.5) ? all[Math.floor(random() * all.length)].p : null }];
  if (r < 0.84) {
    if (chance(0.4)) { const x = pick(all.filter((y) => hasLotCell(y.line))); if (x) return ['align', x, { v: pick(['Middle', 'Bottom', null]) }]; }
    if (chance(0.3)) { const x = pick(all.filter((y) => !y.table.LotsOff && frameToggles(y.table).length)); if (x) { const g = pick(frameToggles(x.table)); return ['frameToggle', x, { rows: g.rows, on: !g.framed }]; } }
    if (chance(0.7)) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); return x && ['addRows', x, { n: pick([1, 3, 5, 10, 15]), above: chance(0.2), id: `ln${++pageN}` }]; }
    return ['number', all[0], {}];
  }
  if (r < 0.86) { const x = pick(all.filter((y) => canCompact(y.page, y.line))); return x && ['trim', x, {}]; }
  if (r < 0.87) { const x = pick(all.filter((y) => trimsOf(y.page, y.line).length)); return x && ['untrim', x, {}]; }
  if (r < 0.92) { const x = pick(all); return x && ['moveRow', x, { to: Math.floor(random() * rowOrder(x.table).length) }]; }
  if (r < 0.95) { const x = pick(all.filter((y) => y.row.Lines.filter((l) => firstText(l)).length > 1)); return x && ['moveLine', x, { to: Math.floor(random() * rowOrder(x.table).length) }]; }
  if (r < 0.97) { const x = pick(objs.filter((y) => isZeroLot(y.line))); return x && ['placeZero', x, { to: Math.floor(random() * rowOrder(x.table).length) }]; }
  if (r < 0.99) { const x = pick(all.filter((y) => canCopyLine(y.page, y.line))); return x && ['total', x, { mode: pick(['above', 'page', 'pages', 'all']), bold: chance(0.3) }]; }
  return ['endMode', all[0], { page: chance(0.3), after: Math.floor(random() * Math.min(6, pages().filter((p) => !p.EndLots).length)) }];
}

// ---------- Contrôles ----------

const problems = [];
const fail = (step, what) => { if (problems.length < 200) problems.push(`#${step} ${what}`); };
const lotsBefore = () => new Map(targets(() => true).map((x) => [x.line, x.line.Lot ?? '']));
const allLinesOf = (p) => p.Tables.flatMap((t) => t.Rows.flatMap((r) => r.Lines));
const allText = () => pages().flatMap((p) => p.Tables.flatMap((t) => t.Rows.flatMap((r) => r.Lines.flatMap((l) => l.Cells.map((c) => c.Text))))).join('\n');

function check(step, op, beforeLots, plan) {
  for (const page of pages()) {
    if (page.EndLots) continue;
    // 1. Image de base inchangée (rien n'a été perdu ni ajouté en dehors des bandes).
    if (baseHeight(page) !== baseH.get(page.Id)) fail(step, `${op} : page ${page.Id} hauteur d'origine ${baseHeight(page)} ≠ ${baseH.get(page.Id)}`);
    page.Tables.forEach((t, ti) => {
      if (!gridTable(t)) return;
      // 2. Filets dans l'ordre, une rangée entre deux filets, ordre affiché valide.
      for (let i = 1; i < t.RowYs.length; i++) if (!(t.RowYs[i] > t.RowYs[i - 1])) fail(step, `${op} : p${page.Id} t${ti} filets dans le désordre (${t.RowYs[i - 1]} ≥ ${t.RowYs[i]})`);
      if (t.Rows.length + 1 !== t.RowYs.length) fail(step, `${op} : p${page.Id} t${ti} ${t.Rows.length} rangées pour ${t.RowYs.length} filets`);
      if (Array.isArray(t.RowOrder) && (t.RowOrder.length !== t.Rows.length || new Set(t.RowOrder).size !== t.Rows.length)) fail(step, `${op} : p${page.Id} t${ti} ordre des rangées invalide`);
      // 3. Chaque case dans sa rangée.
      t.Rows.forEach((row, r) => {
        if (r + 1 >= t.RowYs.length) return;
        for (const l of row.Lines) for (const f of l.Cells) {
          const cy = f.Box.Y + (f.Box.Height - (l.Extra ?? 0)) / 2;
          if (!(cy > t.RowYs[r] - 1 && cy < t.RowYs[r + 1] + 1)) {
            fail(step, `${op} : « ${firstText(l).slice(0, 30)} » hors de sa rangée (${cy.toFixed(1)} pas dans ${t.RowYs[r].toFixed(1)}–${t.RowYs[r + 1].toFixed(1)})`);
            if (process.env.DUMP && !globalThis.dumped) {
              globalThis.dumped = true;
              console.log(`DUMP #${step} ${op} ${JSON.stringify(ops[ops.length - 1])} page ${page.Id} t${ti}`);
              t.Rows.forEach((rw, k) => Math.abs(k - r) <= 3 && console.log(`  r${k} ${t.RowYs[k]?.toFixed(1)}–${t.RowYs[k + 1]?.toFixed(1)} ins=${rw.Inserted ?? '-'} ` + rw.Lines.map((x) => `${firstText(x).replace(/\n/g, '⏎').slice(0, 14)}@${(x.Cells[0].Box.Y + (x.Cells[0].Box.Height - (x.Extra ?? 0)) / 2).toFixed(1)} box=${x.Cells[0].Box.Y.toFixed(0)}+${x.Cells[0].Box.Height.toFixed(0)} x=${x.Extra ?? 0}@${x.ExtraAt ?? 0}`).join(' | ')));
              console.log('  ordre', JSON.stringify(t.RowOrder), 'inserts', (page.Inserts ?? []).map((x) => `${x.Kind}@${x.At}+${x.Height}`).join(', '));
            }
          }
        }
      });
      // 3 ter. L'écriture d'origine d'une case non retouchée n'est jamais coupée par une bande insérée (agrandissement,
      //        ligne ajoutée, espace réglé) : sinon le texte imprimé est coupé en deux sur l'image et ne suit plus la case.
      {
        t.Rows.forEach((row, r) => { for (const l of row.Lines) for (const f of l.Cells) {
          // Écriture qui dépasse de sa rangée (main par-dessus un filet) : une ligne ajoutée juste là la coupe forcément.
          if (r + 1 >= t.RowYs.length || f.Ink?.Y < t.RowYs[r] - 1 || f.Ink?.Y + f.Ink?.Height > t.RowYs[r + 1] + 1) continue;
          if (row.Inserted || isModified(f) || !f.Ink || !(f.Ink.Height > 8) || f.Ink.Height > f.Box.Height - (l.Extra ?? 0) + 4 || f.Ink.Y < f.Box.Y - 4 || inkAtStart.get(f.Id) === false) continue;
          const y0 = Math.ceil(f.Ink.Y + 3), y1 = Math.floor(f.Ink.Y + f.Ink.Height - 3);
          const b0 = toBase(page, y0), b1 = toBase(page, y1);
          if (b0 === null || b1 === null || b1 - b0 !== y1 - y0) fail(step, `${op} : p${page.Id} écriture de « ${firstText(l).slice(0, 20)} » coupée par une bande (${y0}-${y1} → ${b0}-${b1})`);
        } });
      }
      // 3 bis. Lignes d'une rangée qui ne se recouvrent pas : une ligne agrandie ne descend pas sur le milieu de la suivante
      //        (sinon la suivante est cachée sous elle à l'écran et ne se touche plus).
      t.Rows.forEach((row) => {
        for (let i = 0; i + 1 < row.Lines.length; i++) {
          const l = row.Lines[i], n = row.Lines[i + 1];
          if (!l.Cells.length || !n.Cells.length) continue;
          const bottom = Math.max(...l.Cells.map((f) => f.Box.Y + f.Box.Height));
          const mid = Math.min(...n.Cells.map((f) => f.Box.Y + (f.Box.Height - (n.Extra ?? 0)) / 2));
          if (bottom > mid + 1 && !overlapAtStart.has(`${l.Cells[0].Id}|${n.Cells[0].Id}`)) fail(step, `${op} : p${page.Id} « ${firstText(l).slice(0, 20)} » recouvre la ligne suivante « ${firstText(n).slice(0, 20)} » (${bottom.toFixed(0)} > ${mid.toFixed(0)})`);
        }
      });
      // 4. Colonne des lots continue jusqu'au dernier objet.
      if (lotsActive(project) && !t.LotsOff) {
        const order = rowOrder(t), framed = new Set(framedRows(t));
        const objRows = order.filter((r) => t.Rows[r]?.Lines.some((l) => hasLotCell(l) && !l.Deleted));
        if (objRows.length) {
          const a = order.indexOf(objRows[0]), b = order.indexOf(objRows[objRows.length - 1]);
          for (let k = a; k <= b; k++) if (!framed.has(order[k]) && t.Rows[order[k]].Lines.some((l) => hasLotCell(l))) fail(step, `${op} : p${page.Id} rangée ${order[k]} sans colonne de lot`);
        }
      }
    });
  }
  // Pages ajoutées : une case par colonne sur chaque ligne, dans sa colonne ; repères cohérents.
  for (const page of pages()) {
    if (!page.Added) continue;
    if ((page.Added.Tables ?? []).length !== page.Tables.length) fail(step, `${op} : page ajoutée ${page.Id} repères ${page.Added.Tables.length} ≠ ${page.Tables.length} tableaux`);
    page.Tables.forEach((t, ti) => {
      if (!page.Added.Tables[ti]) return;
      const n = t.ColumnXs.length - 1;
      for (let c = 1; c <= n; c++) if (!(t.ColumnXs[c] > t.ColumnXs[c - 1])) fail(step, `${op} : page ajoutée colonnes dans le désordre`);
      for (const l of t.Rows.flatMap((r) => r.Lines)) {
        const cols = l.Cells.map((f) => f.Column);
        if (new Set(cols).size !== cols.length || cols.some((c) => c < 0 || c >= n)) fail(step, `${op} : page ajoutée cases ${cols.join(',')} pour ${n} colonnes`);
        for (const f of l.Cells) if (f.Column >= 0 && f.Column < n && !(f.Box.X >= t.ColumnXs[f.Column] - 2 && f.Box.X + f.Box.Width <= t.ColumnXs[f.Column + 1] + 2)) fail(step, `${op} : page ajoutée case hors de sa colonne`);
      }
    });
  }
  // Ajouter des lignes : toutes ajoutées, et la page n'a pas grandi (la place est prise en bas, sinon page suivante).
  if (op === 'addRows' && lastRows) {
    if (lastRows.res.added !== lastRows.want) fail(step, `addRows : ${lastRows.res.added} lignes ajoutées sur ${lastRows.want}`);
    if (lastRows.grew) fail(step, 'addRows : lignes parties sur une autre page');
    lastRows = null;
  }
  // « + » ici : la ligne a sa case.
  if (op === 'addLotHere' && ops.length && !hasLotCell(resolve(ops[ops.length - 1].t).line)) fail(step, 'addLotHere : pas de case sur la ligne');
  // 5. Chaque objet a sa case.
  for (const o of objectLines(project)) if (!hasLotCell(o.line)) fail(step, `${op} : objet « ${firstText(o.line).slice(0, 30)} » sans case de lot`);
  // 6. Mots tapés toujours là.
  const text = allText();
  for (const w of live) if (!text.includes(w)) fail(step, `${op} : mot tapé « ${w} » perdu`);
  // 7. Numéros : ne changent que là où l'action le veut.
  if (!['lot', 'sync', 'syncApp', 'number', 'addLot', 'removeAdded'].includes(op))
    for (const [l, v] of beforeLots) if ((l.Lot ?? '') !== v && hasLotCell(l) && v !== '') fail(step, `${op} : numéro de « ${firstText(l).slice(0, 30)} » changé ${v} → ${l.Lot}`);
  // Synchroniser : les numéros déjà là ne font que monter (décalés par les cases remplies avant eux), jamais à l'envers.
  if (op === 'sync' || op === 'syncApp')
    for (const [l, v] of beforeLots) if (v !== '' && (l.Lot ?? '') !== v && !(/^\d+$/.test(v) && /^\d+$/.test(l.Lot) && +l.Lot > +v)) fail(step, `sync : numéro ${v} → ${l.Lot}`);
  // 9. Lignes rangées par numéro : à l'écran, de page en page, les numéros ne redescendent jamais
  //    (sauf les lignes posées à la main, les lots 0, les cases vides et les lignes encore vides, qui restent où on les a mis).
  if (project.SortLots) {
    // Rangée (bloc) qui porte plusieurs numéros différents : on ne peut pas la ranger entière (seul le 1er numéro y reste) ;
    // « Synchroniser » ne force rien, ses lignes peuvent rester hors de l'ordre.
    const mixedRow = (l) => { for (const pg of pages()) for (const t of pg.Tables) for (const r of t.Rows) if (r.Lines.includes(l)) return new Set(r.Lines.filter((x) => hasLotCell(x) && (x.SortedLot ?? '').trim()).map((x) => x.SortedLot.trim())).size > 1; return false; };
    const objSet = new Set([...objectLines(project)].map((o) => o.line));
    let prev = null;
    pages().forEach((page, k) => {
      const v = viewOf(project, plan, k);
      const seq = v.lines.filter((e) => e.lotBox && objSet.has(e.line) && !e.line.MoveTo && !e.line.Deleted && (e.line.SortedLot ?? '').trim() && !isZeroLot(e.line) && e.line.Cells.some((c) => c.Text.trim()))
        .sort((a, b) => a.cells[0].box.Y - b.cells[0].box.Y);
      for (const e of seq) {
        if (prev && compareKeys(lotKey(prev.line.SortedLot), lotKey(e.line.SortedLot)) > 0 && !mixedRow(prev.line) && !mixedRow(e.line)) fail(step, `${op} : tri cassé, « ${prev.line.SortedLot} » (${firstText(prev.line).slice(0, 20)}) avant « ${e.line.Lot} » (${firstText(e.line).slice(0, 20)}) page ${k + 1}`);
        prev = e;
      }
    });
  }
  // 10. Écran accessible : chaque ligne (non supprimée) est affichée une fois et une seule, sur une page, avec des cases
  //     de taille positive dans la page ; sinon on ne peut plus la toucher (clic, « + », case de lot).
  {
    const seen = new Map();
    pages().forEach((page, k) => {
      const v = viewOf(project, plan, k), H = plan.pages[k].height, W = page.Width;
      for (const e of v.lines) {
        if (e.carriedOnly) continue;
        seen.set(e.line, (seen.get(e.line) ?? 0) + 1);
        for (const c of e.cells) {
          const b = c.box;
          if (((!(b.Width > 0 && b.Height > 0) && c.f.Text.trim()) || b.X < -2 || b.Y < -2 || b.X + b.Width > W + 2 || b.Y + b.Height > H + 2) && !badAtStart.has(c.f.Id))
            fail(step, `${op} : p${k + 1} case de « ${firstText(e.line).slice(0, 25)} » hors page ou vide (${b.X.toFixed(0)},${b.Y.toFixed(0)} ${b.Width.toFixed(0)}×${b.Height.toFixed(0)} page ${W}×${H})`);
        }
        if (e.lotBox) { const b = e.lotBox; if (!(b.Width > 0 && b.Height > 0) || b.Y < -2 || b.Y + b.Height > H + 2) fail(step, `${op} : p${k + 1} case de lot de « ${firstText(e.line).slice(0, 25)} » hors page ou vide`); }
      }
      // Aucune case affichée par-dessus une autre (même colonne) : celle du dessous ne se toucherait plus.
      const cells = v.lines.filter((e) => !e.line.Deleted && !e.carriedOnly).flatMap((e) => e.cells.map((c) => ({ e, c }))).sort((a, b) => a.c.box.Y - b.c.box.Y);
      for (let i = 0; i < cells.length; i++)
        for (let j = i + 1; j < cells.length && cells[j].c.box.Y < cells[i].c.box.Y + cells[i].c.box.Height; j++) {
          const A = cells[i].c, B = cells[j].c;
          if (A.f.Column !== B.f.Column || cells[i].e.line === cells[j].e.line) continue;
          const ov = Math.min(A.box.Y + A.box.Height, B.box.Y + B.box.Height) - Math.max(A.box.Y, B.box.Y);
          const ox = Math.min(A.box.X + A.box.Width, B.box.X + B.box.Width) - Math.max(A.box.X, B.box.X);
          if (ov > 0.5 * Math.min(A.box.Height, B.box.Height) && Math.min(A.box.Height, B.box.Height) >= 20 && ox > 0 && !badAtStart.has(A.f.Id) && !badAtStart.has(B.f.Id) && !overlapAtStart.has(`${A.f.Id}|${B.f.Id}`) && !overlapAtStart.has(`${B.f.Id}|${A.f.Id}`) && !overlapAtStart.has(`${cells[i].e.line.Cells[0].Id}|${cells[j].e.line.Cells[0].Id}`))
            fail(step, `${op} : p${k + 1} case « ${firstText(cells[j].e.line).slice(0, 20)} » sous « ${firstText(cells[i].e.line).slice(0, 20)} » (recouverte à l'écran)`);
        }
    });
    const zeroes = new Set(plan.units.filter((u) => u.kind === 'deleted').flatMap((u) => u.lines));
    pages().forEach((page, k) => {
      if (page.EndLots) return;
      page.Tables.forEach((t) => {
        if (!gridTable(t)) return;
        for (const row of t.Rows) for (const l of row.Lines) {
          if (l.Deleted || zeroes.has(l) || l.Cells.length === 0) continue;
          const n = seen.get(l) ?? 0;
          if (n !== 1) fail(step, `${op} : p${k + 1} ligne « ${firstText(l).slice(0, 25)} » affichée ${n} fois (inaccessible à l'écran)`);
        }
      });
    });
  }
  // 8. Écran : chaque page s'affiche ; chaque objet visible a sa case de lot à l'écran.
  pages().forEach((page, k) => {
    const v = viewOf(project, plan, k);
    if (!(plan.pages[k].height > 0)) fail(step, `${op} : page ${k + 1} hauteur ${plan.pages[k].height}`);
    if (lotsActive(project))
      for (const e of v.lines) if (!e.carriedOnly && hasLotCell(e.line) && !e.table.LotsOff && !e.lotBox) fail(step, `${op} : « ${firstText(e.line).slice(0, 30)} » sans case à l'écran`);
  });
}

// ---------- Contrôle sur l'image : le trait entre le numéro et la désignation suit partout ----------

/** Chaque rangée tracée de la colonne des lots : trait gauche de la colonne et trait gauche du tableau présents (3 hauteurs). */
function pixelCheck(step, op) {
  for (const pg0 of pages()) {
    if (pg0.EndLots) continue;
    // Sur une copie : la mesure des traits (gardée dans le projet à la 1re mesure) ne doit pas dépendre de ce contrôle.
    const pg = structuredClone(pg0);
    const img = drawLotColumns(closeTables(stretch(imageOf(pg0), pg), pg), pg);
    for (const f of frames(img, pg)) {
      for (const r of f.rows) {
        const y0 = Math.floor(f.table.RowYs[r] + 0.5) + 3, y1 = Math.floor(f.table.RowYs[r + 1] + 0.5) - 3;
        for (const y of [y0, (y0 + y1) >> 1, y1]) {
          if (y1 <= y0 || y < 0 || y >= img.h) continue;
          const dark = (a, b) => { for (let x = Math.max(0, a); x <= Math.min(img.w - 1, b); x++) if (img.data[(y * img.w + x) * img.ch] < 150) return true; return false; };
          if (!dark(f.right - 8, f.right + 3)) fail(step, `${op} : p${pg.Id} rangée ${r} : trait numéro / désignation absent (y ${y})` + (process.env.PIXDBG ? ` right ${f.right} rangée ${f.table.RowYs[r].toFixed(1)}-${f.table.RowYs[r + 1].toFixed(1)} ` + Array.from({ length: 30 }, (_, i) => (img.data[(y * img.w + f.right - 20 + i) * img.ch] < 150 ? '#' : '.')).join('') : ''));
          if (!dark(f.left - 3, f.left + 3)) fail(step, `${op} : p${pg.Id} rangée ${r} : trait gauche de la colonne absent (y ${y})`);
        }
        // Case de lot en face de sa ligne : dans sa rangée.
        for (const l of f.table.Rows[r].Lines) {
          if (!hasLotCell(l) || l.Deleted) continue;
          const b = numberBox(f.table, l, columnWidth(pg)), cy = b.Y + b.Height / 2;
          if (!(cy > f.table.RowYs[r] - 1 && cy < f.table.RowYs[r + 1] + 1)) fail(step, `${op} : case de lot de « ${firstText(l).slice(0, 25)} » hors de sa rangée`);
        }
      }
    }
  }
}
const PIXEL = Number(process.env.PIXEL ?? 25);

// ---------- Rendu (pour comparer avec Windows) ----------

function renderAll(plan) {
  const imgs = pages().map((pg) => (pg.EndLots ? null : drawLotColumns(closeTables(stretch(imageOf(pg), pg), pg), pg)));
  return pages().map((pg, k) => {
    const src = imgs[plan.pages[k].template ?? k];
    if (!src) return null;
    const crops = new Map(plan.pages[k].pieces.filter((x) => x.kind === 'unit').map((x) => [x.unit, unitCrop(x.unit, imgs[x.unit.p])]));
    const out = composePage(project, plan, k, src, crops);
    if (out.h !== plan.pages[k].height) fail('fin', `page ${k + 1} : image ${out.h} ≠ plan ${plan.pages[k].height}`);
    return out;
  });
}

// ---------- Traits du tableau sur l'image composée (ce que voit le client) ----------

/**
 * Pour chaque page : nombre de rangées affichées où un filet vertical du tableau manque (pas d'encre à ± 4 px de la
 * colonne, au milieu de la rangée) et où le filet horizontal du haut de la rangée manque (sur 3 abscisses).
 */
function ruleGaps(plan, imgs) {
  return pages().map((page, k) => {
    const img = imgs[k];
    if (!img) return { v: 0, h: 0, where: [] };
    const v = viewOf(project, plan, k);
    const dark = (x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h && img.data[(y * img.w + x) * img.ch] < 185;
    const near = (x, y, r) => { for (let d = -r; d <= r; d++) if (dark(x + d, y)) return true; return false; };
    const nearV = (x, y, r) => { for (let d = -r; d <= r; d++) if (dark(x, y + d)) return true; return false; };
    let gv = 0, gh = 0; const where = [];
    for (const t of v.tables) {
      if (!gridTable(t.table)) continue;
      const ys = t.RowYs;
      for (let i = 0; i + 1 < ys.length; i++) {
        const y0 = Math.round(ys[i]), y1 = Math.round(ys[i + 1]);
        if (y1 - y0 < 12) continue;
        const ym = (y0 + y1) >> 1;
        for (const cx of t.ColumnXs) if (!near(Math.round(cx), ym, 4)) { gv++; if (where.length < 3) where.push(`v x${Math.round(cx)} y${ym}`); }
        const xs = [0.25, 0.5, 0.75].map((f) => Math.round(t.ColumnXs[0] + f * (t.ColumnXs[t.ColumnXs.length - 1] - t.ColumnXs[0])));
        if (i > 0 && xs.filter((x) => !nearV(x, y0, 5)).length >= 2) { gh++; if (where.length < 3) where.push(`h y${y0}`); }
      }
    }
    return { v: gv, h: gh, where };
  });
}

// ---------- Déroulé ----------

// Part des pas « déplacer un lot » (MOVE=1 : beaucoup plus souvent, pour éprouver les déplacements d'une page à l'autre).
const MOVE = process.env.MOVE ? 1 : 0.15;
const ops = [];
function run(op, x, args) {
  const beforeLots = lotsBefore();
  const t = ref(x);
  if (op === 'type') for (const w of args.lines.join(' ').match(/mot\d+/g) ?? []) live.add(w);
  if (op === 'addWord') live.add(args.w);
  if (op === 'removeWord') live.delete(args.w);
  if (op === 'blank' && args.text) live.add(args.text.split(' ')[1]);
  if (op === 'removeAdded') for (const l of resolve(t).row.Lines) for (const w of l.Cells[0].Text.match(/mot\d+/g) ?? []) live.delete(w);
  if (op === 'fill') live.add(args.w);
  if (op === 'removePage') for (const l of allLinesOf(pages()[t.p])) for (const c of l.Cells) for (const w of c.Text.match(/mot\d+/g) ?? []) live.delete(w);
  try {
    const res = ACTIONS[op](t, args);
    if (op === 'blank' && !res && args.text) live.delete(args.text.split(' ')[1]); // ligne vide refusée : rien de tapé
  } catch (e) { fail(ops.length, `${op} : ERREUR ${e.message}\n${e.stack?.split('\n').slice(1, 4).join('\n')}`); }
  ops.push({ op, t, a: args });
  if (process.env.TRACEROW) {
    const [tp, tt, to] = process.env.TRACEROW.split(',').map(Number);
    const tb = pages()[tp]?.Tables[tt], rr = tb && rowOrder(tb)[to];
    if (tb && rr !== undefined) console.log(`#${ops.length} ${op} ${JSON.stringify(t)} ${JSON.stringify(args).slice(0, 60)} | r${rr} ${tb.RowYs[rr].toFixed(0)}-${tb.RowYs[rr + 1].toFixed(0)} ` + tb.Rows[rr].Lines.map((l) => `[${l.Deleted ? 'X' : ''}${hasLotCell(l) ? 'L' : ''} ${l.Cells[0].Box.Y.toFixed(0)}+${l.Cells[0].Box.Height.toFixed(0)} x${l.Extra ?? 0}@${(l.ExtraAt ?? 0).toFixed?.(0)} « ${firstText(l).slice(0, 10)} »]`).join(' '));
  }
  let plan;
  if (process.env.RULETRACE && gapsById0) {
    const pl = after(), imgs = renderAll(pl), g = ruleGaps(pl, imgs);
    if (process.env.RULEDUMP && process.env.RULEDUMP.split(',').map(Number).includes(ops.length)) imgs.forEach((im, k) => im && writePgm(`/tmp/rd-${ops.length}-p${k + 1}.pgm`, im));
    const tot = g.reduce((s, x, k) => s + (pages()[k].EndLots ? 0 : x.h + x.v), 0);
    if (tot !== (run.lastTot ?? -1)) console.log(`#${ops.length} ${op} ${JSON.stringify(t)} ${JSON.stringify(args).slice(0, 80)} → manquants ${tot} ` + g.map((x, k) => `p${k + 1}:${x.v}/${x.h} ${x.where.join(';')}`).filter((s) => !/:0\/0/.test(s)).join(' | '));
    run.lastTot = tot;
  }
  try { plan = lastPlan = after(); check(ops.length, op, beforeLots, plan); if (PIXEL > 0 && ops.length % PIXEL === 0) pixelCheck(ops.length, op); } catch (e) { fail(ops.length, `${op} (après) : ERREUR ${e.message}\n${e.stack?.split('\n').slice(1, 4).join('\n')}`); }
  return plan;
}

// Cases déjà vides ou hors page à l'import (lecture de la page) : signalées à part, pas à chaque pas.
const badAtStart = new Set(pages().flatMap((p) => p.Tables.flatMap((t) => t.Rows.flatMap((r) => r.Lines.flatMap((l) => l.Cells)))).filter((f) => !(f.Box.Width > 0 && f.Box.Height > 0)).map((f) => f.Id));
if (badAtStart.size) console.log(`À l'import : ${badAtStart.size} case(s) de taille nulle`);
// Écritures déjà coupées à l'ouverture (projet d'une version précédente) : pas comptées.
const inkAtStart = new Map();
for (const p of pages()) for (const t of p.Tables) for (const row of t.Rows) for (const l of row.Lines) for (const f of l.Cells) {
  if (!f.Ink || !(f.Ink.Height > 2)) continue;
  const y0 = Math.ceil(f.Ink.Y + 3), y1 = Math.floor(f.Ink.Y + f.Ink.Height - 3), b0 = toBase(p, y0), b1 = toBase(p, y1);
  inkAtStart.set(f.Id, !(b0 === null || b1 === null || b1 - b0 !== y1 - y0));
}
const overlapAtStart = new Set();
for (const p of pages()) for (const t of p.Tables) for (const row of t.Rows) for (let i = 0; i + 1 < row.Lines.length; i++) {
  const l = row.Lines[i], n = row.Lines[i + 1];
  if (!l.Cells.length || !n.Cells.length) continue;
  if (Math.max(...l.Cells.map((f) => f.Box.Y + f.Box.Height)) > Math.min(...n.Cells.map((f) => f.Box.Y + f.Box.Height / 2)) + 1) overlapAtStart.add(`${l.Cells[0].Id}|${n.Cells[0].Id}`);
}
for (const p of pages()) {
  const cs = p.Tables.flatMap((t) => t.Rows.flatMap((r) => r.Lines.flatMap((l) => l.Cells))).sort((a, b) => a.Box.Y - b.Box.Y);
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length && cs[j].Box.Y < cs[i].Box.Y + cs[i].Box.Height; j++)
    if (cs[i].Column === cs[j].Column && Math.min(cs[i].Box.Y + cs[i].Box.Height, cs[j].Box.Y + cs[j].Box.Height) - cs[j].Box.Y > 0.5 * Math.min(cs[i].Box.Height, cs[j].Box.Height)) overlapAtStart.add(`${cs[i].Id}|${cs[j].Id}`);
}
if (overlapAtStart.size) console.log(`À l'import : ${overlapAtStart.size} ligne(s) qui en recouvrent une autre`);
// Départ : lots sur les pages proposées, synchronisés.
setLotTables(project, new Set(pages().flatMap((p) => lotTables(p).filter((x) => defaultLotChoice(project, x.table)).map((x) => x.table))));
createEmptyLots(project);
fillLotsAutomatically(project);
lastPlan = after();
// Comme à l'écran : la page s'affiche (colonne des lots tracée) avant toute manipulation.
for (const pg of pages()) if (!pg.EndLots) frames(stretch(images.get(pg.Id), pg), pg);

// Traits au départ (le scan peut déjà en manquer) : on contrôle à la fin qu'il n'en manque pas plus.
const gaps0 = process.env.RULES === '0' ? null : ruleGaps(lastPlan, renderAll(lastPlan));
const gapsById0 = gaps0 && new Map(pages().map((p, k) => [p.Id, gaps0[k]]));

// Tri par numéro de lot dès le départ (SORT=1) : toutes les manipulations se font sur les lignes triées.
if (process.env.SORT) run('sortLots', targets(() => true)[0], { on: true });
// 1) La manipulation de la vidéo (page 7, RICE COOKER) si elle est dans le document.
const rice = process.env.NOVIDEO ? null : targets((x) => /^1 RICE COOKER/.test(firstText(x.line)))[0];
if (rice) {
  run('type', rice, { lines: ['REPARTIS SUR LE SITE : mot9001', '2 Mac book pro Annee 2017/2018 Model A1990 mot9002', '2 ordinateurs portables Asus mot9003', '2 ordinateurs poitables Acer mot9004'] });
  for (let k = 0; k < 4; k++) {
    const x = targets((y) => y.line.Cells[0].Text.includes('\n') && /mot900/.test(y.line.Cells[0].Text))[0];
    if (x) run('typed', x, { from: 1 });
  }
  for (const w of ['mot9002', 'mot9003']) { const x = targets((y) => y.line.Cells[0].Text.includes(w))[0]; if (x) run('blank', x, { above: false, text: '' }); }
  for (const w of ['mot9001', 'mot9002', 'mot9003', 'mot9004']) { const x = targets((y) => y.line.Cells[0].Text.includes(w) && hasLotCell(y.line))[0]; if (x) run('lot', x, { v: String(500 + Number(w.slice(-1))) }); }
  const x = targets((y) => y.line.Cells[0].Text.includes('mot9004'))[0];
  if (x) run('sync', x, { page: x.p });
}
const video = ops.length;

// 2) Manipulations au hasard.
let guard = 0;
while (ops.length - video < COUNT && guard++ < COUNT * 20) {
  const c = choose();
  if (!c || !c[1]) continue;
  const [op, x, args] = c;
  if (['copy', 'blank', 'typed', 'total'].includes(op)) added++;
  if (op === 'split' || op === 'splitBelow' || op === 'moveLine') added += 0; // rangées en plus, pas de ligne en plus
  run(op, x, args);
  if (process.env.STOPAT && ops.length === Number(process.env.STOPAT)) { mkdirSync(outDir, { recursive: true }); writeFileSync(join(outDir, 'project.json'), JSON.stringify(project)); console.log('arrêt au pas', ops.length); process.exit(0); }
}

const plan = after();
pixelCheck('fin', 'fin');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'ops.json'), JSON.stringify({ seed: SEED, video, ops }));
writeFileSync(join(outDir, 'export.txt'), buildTxt(project).text);
if (process.env.SAVE) writeFileSync(join(outDir, 'project.json'), JSON.stringify(project));
const finalImgs = renderAll(plan);
finalImgs.forEach((img, k) => img && writePgm(join(outDir, `page${k + 1}.pgm`), img));
if (gapsById0) {
  const g1 = ruleGaps(plan, finalImgs);
  pages().forEach((p, k) => {
    const a = gapsById0.get(p.Id) ?? { v: 0, h: 0 }, b = g1[k];
    if (!p.EndLots && (b.v > a.v + 2 || b.h > a.h + 2)) fail('fin', `page ${k + 1} (${p.Id}) : traits du tableau manquants ${a.v}→${b.v} verticaux, ${a.h}→${b.h} horizontaux (${b.where.join(', ')})`);
  });
}
if (process.env.COLS) pages().forEach((pg, k) => console.log(`page ${k + 1} ${pg.EndLots ? 'FIN' : pg.Id} tableaux ${pg.Tables.map((t) => Math.round(t.ColumnXs?.[0] ?? -1)).join(',')} colonne lots ${Math.round(columnWidth(pg))} hauteurs texte ${[...new Set(pg.Tables.flatMap((t) => t.Rows.flatMap((r) => r.Lines.map((l) => Math.round(l.Cells[0]?.FontSize ?? 0)))))].sort((x, y) => x - y).slice(0, 8).join('/')}`));
if (process.env.FRAMES) pages().forEach((pg, k) => { if (pg.EndLots) return; const img = stretch(imageOf(pg), pg); for (const f of frames(img, pg)) console.log(`page ${k + 1} cadre left ${f.left} right ${f.right} vThick ${f.vThick} hThick ${f.hThick} couleur ${f.color} rangées ${f.rows.length}`); });
if (process.env.UNITS) plan.pages.forEach((pp, k) => { const us = pp.pieces.filter((x) => x.kind === 'unit'); if (us.length) console.log(`page ${k + 1} : ${us.length} lots 0 recollés : ` + us.slice(0, 6).map((x) => `[p${x.unit.p + 1} « ${firstText(x.unit.object).slice(0, 18)} » shift ${x.unit.shift.join('/')} src ${x.unit.table.ColumnXs.slice(0, 2).map(Math.round)} dst ${x.unit.dest.table.ColumnXs.slice(0, 2).map(Math.round)}]`).join(' ')); });
if (process.env.FIRSTP) console.log(problems.slice(0, 4).join('\n'));
const counts = ops.reduce((m, o) => ((m[o.op] = (m[o.op] ?? 0) + 1), m), {});
console.log(`${ops.length} manipulations (dont ${video} de la vidéo), ${added} lignes ajoutées, ${pages().length} pages, ${[...objectLines(project)].length} objets`);
console.log(Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', '));
const kinds = problems.reduce((m, p) => { const k = p.replace(/^#\S+ /, '').replace(/« [^»]*»/g, '«…»').replace(/[\d.]+/g, 'N').slice(0, 70); (m[k] ??= []).push(p); return m; }, {});
console.log(problems.length ? `${problems.length} problème(s) :\n${Object.entries(kinds).map(([k, v]) => `  ${v.length} × ${k}\n      ex. ${v[0].slice(0, 220)}`).join('\n')}` : 'Aucun problème.');
process.exit(problems.length ? 1 : 0);
