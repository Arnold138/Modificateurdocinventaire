// Tests du cœur JavaScript (version iPad) sur les mêmes pages que la version Windows.
// Usage : node web/tests/test.mjs [fichier .txt exporté par la version Windows, pour comparaison]
import { clusterAt, addInkLineAt } from '../core/inklines.js';
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalize, raster } from '../core/imaging.js';
import { detectGrids } from '../core/rules.js';
import { emptyFieldsWithInk, prepareCell, applyCellWords } from '../core/ocrprep.js';
import { newPage, newProject, analyze, reclassify, allFields, cycleKind, addLockZone, upgradePage } from '../core/model.js';
import { buildTxt, composeIntoSource, paperColor } from '../core/exports.js';
import { buildPdf, jpegInfo } from '../core/pdf.js';
import { textItems } from '../core/textlayer.js';
import { parseDelimited, buildDataPage } from '../core/importers.js';
import { packProject, unpackProject } from '../core/store.js';
import { numberLots, setLot, resyncLots, clearLots, lotsActive, objectLines, repairName, removeLot, addLot, canAddLot, createEmptyLots, fillLotsAutomatically } from '../core/lots.js';
import { drawLotColumns, frames, framedRows } from '../core/lotcolumn.js';
import { setExtra, stretch, extraFor, toBase, shiftBelow } from '../core/layout.js';
import { toggleStrike, isStruck, adjustStrikes, setColor, colorRuns } from '../core/strikes.js';
import { planArrangement, composePage, unitCrop, viewOf, pageArranged, syncEndPages, cutY } from '../core/arrange.js';
import { Rect } from '../core/geometry.js';
import { recomputeTotals, parseAmount, formatAmount } from '../core/totals.js';
import { isZeroLot } from '../core/lots.js';
import { forgetTrims, rowGaps, setGap } from '../core/rows.js';
import { insertBand } from '../core/layout.js';
import { copyLine, splitAt, splitTypedText, removeAddedRow, canCopyLine, canSplit, addedRowOf, addBlankLine, splitBelow, canSplitBelow, addTotalLine, lastObjectLine, rowTrimOf, trimRow, untrimRow, trimsOf } from '../core/rows.js';
import { lotTables, tableHasObjects, setLotTables } from '../core/lots.js';
import { carryOver, allLines as linesOf, looksLikeTotal } from '../core/model.js';
import { detectPage } from '../core/imaging.js';
import { totalExtra, baseHeight, tallExtra, reseatExtras, baseBox } from '../core/layout.js';
import { hasLotCell as hasLotCellT } from '../core/lots.js';
import { addBlankPage, blankBase, canBeModel, addColumn, removeColumn, canRemoveColumn, addRows } from '../core/addpage.js';
import { repairPending, untouched, regrid } from '../core/pagerepair.js';
import { setNarrowing, narrowOf, wrapWidth, snapshotSort } from '../core/lots.js';

const FIX = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'fixtures');

function readPgm(path) {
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

const cache = {};
function load(name) {
  if (cache[name]) return cache[name];
  const src = readPgm(join(FIX, name + '.pgm.gz'));
  const n = normalize(src);
  const words = readFileSync(join(FIX, name + '.words.tsv'), 'utf8').split('\n').filter((l) => l)
    .map((l) => l.split('\t')).map((p) => ({ Text: p[0], Box: { X: +p[1], Y: +p[2], Width: +p[3], Height: +p[4] } }));
  return (cache[name] = { src, n, words });
}

function analyzePage(name) {
  const { n, words } = load(name);
  const page = newPage({ Id: name, SourceName: name + '.jpg', Crop: n.crop, Skew: n.skew });
  analyze(page, n.image, words);
  const reread = {};
  for (const l of readFileSync(join(FIX, name + '.reread.tsv'), 'utf8').split('\n').filter((x) => x)) {
    const p = l.split('\t');
    (reread[p[0]] ??= []).push({ Text: p[1], Box: { X: +p[2], Y: +p[3], Width: +p[4], Height: +p[5] } });
  }
  for (const f of emptyFieldsWithInk(page, n.image))
    if (reread[f.Id]) { const c = prepareCell(n.image, f.Box); applyCellWords(f, reread[f.Id], c.scale, c.origin); }
  reclassify(page);
  return page;
}

let failed = 0, count = 0;
function test(name, fn) {
  count++;
  const t0 = Date.now();
  try { fn(); console.log(`  OK    ${name} (${Date.now() - t0} ms)`); }
  catch (e) { failed++; console.log(`  ÉCHEC ${name} : ${e.message}`); }
}
const check = (c, m) => { if (!c) throw new Error(m); };
const eq = (e, a, m) => { if (e !== a) throw new Error(`${m} : attendu « ${e} », obtenu « ${a} »`); };
const threePages = () => { const p = newProject(); for (const n of ['page1', 'page2', 'page5']) p.Pages.push(analyzePage(n)); return p; };
const lines = (p) => buildTxt(p).text.split('\r\n').slice(0, -1);

test('Redressement : cadre noir retiré, inclinaison mesurée', () => {
  const { n } = load('page5');
  check(n.crop.TopLeft.X > 28, 'cadre noir non exclu');
  check(n.skew < -0.1 && n.skew > -0.8, `inclinaison ${n.skew}`);
});

test('Grilles des trois pages', () => {
  eq('28', String(analyzePage('page1').Tables[0].Rows.length), 'page 1');
  eq('34', String(analyzePage('page2').Tables[0].Rows.length), 'page 2');
  eq('6,3,4', analyzePage('page5').Tables.map((t) => t.Rows.length).join(','), 'page 5');
});

test('Export : titres seuls, valeurs rattachées, une ligne par ligne imprimée', () => {
  const l = lines(threePages());
  const i = l.indexOf("DANS L'ENTREPOT");
  check(i >= 0, 'titre absent');
  eq('2 laves main en inox + 1 sanibroyeur SPEED\t130\t70', l[i + 1], 'article sous le titre');
  const j = l.findIndex((x) => x.startsWith('1 compresseur'));
  eq('CD3+ +/- 14130 heures', l[j + 1], 'suite de l\'article');
  check(l.includes('TOTAL STOCK\t44550\t9000'), 'total');
});

test('Modifier un titre, un chiffre, un texte ne déplace rien', () => {
  const p = threePages();
  const before = JSON.stringify([...p.Pages.flatMap((pg) => [...allFields(pg)])].map((f) => [f.Box, f.Ink, f.FontSize]));
  const ls = p.Pages[0].Tables[0].Rows.flatMap((r) => r.Lines);
  ls.find((l) => l.Cells[0].Text === 'SALLE LAVAGE :').Cells[0].Text = 'SALLE DE BAIN :';
  ls.find((l) => l.Cells[0].Text === '1 table pliante').Cells[1].Text = '30';
  const after = JSON.stringify([...p.Pages.flatMap((pg) => [...allFields(pg)])].map((f) => [f.Box, f.Ink, f.FontSize]));
  eq(before, after, 'géométrie');
  const l = lines(p);
  check(l.includes('SALLE DE BAIN :') && l.includes('1 table pliante\t30\tmémoire'), 'export modifié');
});

test('Type de ligne choisi par l\'utilisateur conservé', () => {
  const page = analyzePage('page5');
  const line = page.Tables[0].Rows.flatMap((r) => r.Lines).find((l) => l.Cells[0].Text === 'CARTONNAGE');
  eq('Titre', cycleKind(line), 'cycle');
  reclassify(page);
  eq('Titre', line.Kind, 'conservé');
});

test('Zone verrouillée', () => {
  const page = analyzePage('page1');
  const f = page.Tables[0].Rows.flatMap((r) => r.Lines).find((l) => l.Cells[0].Text === '1 table pliante').Cells[0];
  f.Text = 'x';
  addLockZone(page, { X: f.Box.X - 5, Y: f.Box.Y - 5, Width: f.Box.Width + 10, Height: f.Box.Height + 10 });
  check(f.Locked && f.Text === '1 table pliante', 'verrou');
});

test('Export image : seule la case modifiée change', () => {
  const page = analyzePage('page5');
  const { src, n } = load('page5');
  const f = page.Tables[0].Rows.flatMap((r) => r.Lines).find((l) => l.Cells[0].Text === 'CARTONNAGE').Cells[1];
  f.Text = '17000';
  const edited = raster(n.image.w, n.image.h, 1, new Uint8ClampedArray(n.image.data));
  for (let y = Math.trunc(f.Box.Y) + 1; y < Math.trunc(f.Box.Y + f.Box.Height); y++)
    for (let x = Math.trunc(f.Box.X) + 1; x < Math.trunc(f.Box.X + f.Box.Width); x++) edited.data[y * edited.w + x] = 0;
  const out = composeIntoSource(src, page, edited);
  let changed = 0;
  for (let i = 0; i < src.data.length; i++) if (src.data[i] !== out.data[i * 4]) changed++;
  check(changed > 0 && changed < f.Box.Width * f.Box.Height * 1.2, `pixels modifiés : ${changed}`);
  const [r] = paperColor(n.image, f.Box);
  check(r > 200, 'couleur du papier');
});

test('Projet .inventaire : écriture puis relecture', () => {
  const p = threePages();
  p.Pages[0].Tables[0].Rows[2].Lines[0].Cells[0].Text = 'modifié';
  const back = unpackProject(packProject(p, {}));
  eq(buildTxt(p).text, buildTxt(back.project).text, 'export identique');
});

test('Import CSV', () => {
  const rows = parseDelimited('Désignation;exploitation;réalisation\r\nDANS L\'ENTREPOT;;\r\n"2 laves; inox";130;70\r\nTOTAL;15 000;8 000\r\n', '.csv');
  const p = newProject(); p.Pages.push(buildDataPage('x.csv', rows));
  eq("Désignation\texploitation\tréalisation|DANS L'ENTREPOT|2 laves; inox\t130\t70|TOTAL\t15000\t8000", lines(p).join('|'), 'export CSV');
});

test('Lots : un par objet, continus ; un numéro tapé ne change rien d\'autre, « Synchroniser » remplit', () => {
  const p = threePages();
  numberLots(p, 1);
  const objs = [...objectLines(p)].map((o) => o.line);
  eq('1', objs[0].Lot, 'premier');
  eq(String(objs.length), objs[objs.length - 1].Lot, 'dernier');
  setLot(p, objs[9], '81');
  eq('9', objs[8].Lot, 'avant inchangé');
  eq('11', objs[10].Lot, 'suivant inchangé (rien ne bouge tout seul)');
  fillLotsAutomatically(p);
  eq('81|11', `${objs[9].Lot}|${objs[10].Lot}`, 'synchronisé : rien de rempli ne bouge');
  objs[11].Kind = 'Titre'; objs[11].KindChosenByUser = true;
  resyncLots(p);
  eq('', objs[11].Lot, 'titre sans lot');
  eq('13', objs[12].Lot, 'les autres ne bougent pas');
  fillLotsAutomatically(p);
  eq('13', objs[12].Lot, 'toujours pas à la synchronisation');
  objs[11].Kind = 'Article'; objs[11].KindChosenByUser = false;
  clearLots(p);
  check(!lotsActive(p), 'enlevés');
});

test('Synchroniser garde la progression : case vide insérée, suite décalée ; ordre fait à la main gardé ; page par page', () => {
  const p = threePages();
  numberLots(p, 1);
  const objs = [...objectLines(p)].map((o) => o.line), N = objs.length;
  // Une ligne ajoutée entre le 5 et le 6 : sa case est vide, les suivants ont gardé 6, 7…
  for (let i = objs.length - 1; i > 5; i--) objs[i].Lot = String(i);
  objs[5].Lot = ''; objs[5].LotManual = false;
  fillLotsAutomatically(p);
  eq(`5|6|7|8|${N}`, [objs[4], objs[5], objs[6], objs[7], objs[N - 1]].map((l) => l.Lot).join('|'), 'case vide → 6, la suite décalée');
  // Ligne supprimée : un trou, rien ne bouge à la synchronisation.
  objs[2].Deleted = true;
  fillLotsAutomatically(p);
  eq('2|4', `${objs[1].Lot}|${objs[3].Lot}`, 'trou gardé');
  objs[2].Deleted = false;
  resyncLots(p);
  // Ordre tapé à la main : 30, 29, 6 puis une case vide → 7 ; rien d'autre ne bouge.
  setLot(p, objs[0], '30'); setLot(p, objs[1], '29'); setLot(p, objs[2], '6');
  objs[3].Lot = '';
  fillLotsAutomatically(p);
  eq('30|29|6|7|5', objs.slice(0, 5).map((l) => l.Lot).join('|'), 'ordre fait à la main respecté');
  // Seulement la page choisie.
  const last = p.Pages[2], o2 = [...objectLines(p)].filter((o) => o.page === last).map((o) => o.line);
  const first = [...objectLines(p)][0].line;
  o2[0].Lot = ''; first.Lot = '';
  fillLotsAutomatically(p, [last]);
  check(o2[0].Lot !== '' && first.Lot === '', 'page choisie remplie, les autres non');
});

test('Lots : colonne vide, on remplit soi-même', () => {
  const p = threePages();
  createEmptyLots(p);
  const objs = [...objectLines(p)].map((o) => o.line);
  check(lotsActive(p) && objs.every((l) => l.LotSlot && l.Lot === ''), 'cases vides');
  setLot(p, objs[2], '5');
  check(objs.every((l, i) => i === 2 || l.Lot === ''), 'aucune autre case remplie');
  fillLotsAutomatically(p);
  eq('1,2,5,6', objs.slice(0, 4).map((l) => l.Lot).join(','), 'synchronisation');
});

test('Lots : poubelle et « + » sans renuméroter', () => {
  const p = threePages();
  numberLots(p, 1);
  const objs = [...objectLines(p)].map((o) => o.line);
  removeLot(p, objs[30]);
  eq('', objs[30].Lot, 'ligne retirée');
  check(!objs[30].LotSlot, 'case retirée');
  eq('32', objs[31].Lot, 'le suivant garde son numéro');
  check(canAddLot(objs[30]), '« + » possible');
  addLot(p, objs[30]);
  check(objs[30].LotSlot && objs[30].Lot === '', 'case vide remise');
  fillLotsAutomatically(p);
  eq('31', objs[30].Lot, 'synchronisée');
});

test('Lots : ni sur les totaux, ni sur l\'en-tête, ni sur le récapitulatif', () => {
  const rows = [['RECAPITULATIF', '', ''], ['', 'exploitation', 'réalisation'], ['I - MOBILIER ET MATERIEL', '148 760', '47 405'],
    ['II - STOCK', '44 550', '9 000'], ['TOTAL GENERAL', '193 310', '56 405']];
  const p = newProject(); p.Pages.push(buildDataPage('recap.csv', rows));
  const ls = p.Pages[0].Tables[0].Rows.flatMap((r) => r.Lines);
  eq('EnTete', ls[1].Kind, 'en-tête du récapitulatif');
  eq('Total', ls[4].Kind, 'total');
  createEmptyLots(p);
  eq(0, [...objectLines(p)].length, 'aucun objet');
});

test('Colonne des lots tracée dans la marge, seulement sur les objets (pas sous le dernier, pas sur les totaux)', () => {
  const page = analyzePage('page5');
  const p = newProject(); p.Pages.push(page);
  numberLots(p, 1);
  const { n } = load('page5');
  const out = drawLotColumns(n.image, page);
  const fr = frames(n.image, page);
  eq(3, fr.length, 'trois tableaux encadrés');
  eq('0,1,2,3,4', framedRows(page.Tables[0]).join(','), 'en-tête et objets, pas TOTAL STOCK');
  let changed = 0, outside = 0;
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++) {
      const i = y * out.w + x;
      if (out.data[i] === n.image.data[i]) continue;
      changed++;
      const inside = fr.some((f) => x >= f.left - 8 && x < f.right && f.rows.some((r) => y >= f.table.RowYs[r] - 8 && y <= f.table.RowYs[r + 1] + 8));
      if (!inside) outside++;
    }
  check(changed > 1000, `pixels tracés : ${changed}`);
  eq(0, outside, 'pixels modifiés hors de la colonne');
  const total = page.Tables[0].RowYs[5] + 6;
  let onTotal = 0;
  for (let x = fr[0].left - 4; x < fr[0].right; x++) if (out.data[Math.round(total) * out.w + x] !== n.image.data[Math.round(total) * out.w + x]) onTotal++;
  eq(0, onTotal, 'rien dessiné sur la rangée TOTAL STOCK');
});

test('Rangée sans texte lu (total sur fond gris) : cases vides modifiables', () => {
  const { n, words } = load('page5');
  const page = newPage({ Id: 'page5' });
  analyze(page, n.image, words.filter((w) => !(w.Box.Y + w.Box.Height / 2 > 530 && w.Box.Y + w.Box.Height / 2 < 556)));
  const row = page.Tables[0].Rows[5];
  eq(1, row.Lines.length, 'une ligne vide');
  eq(3, row.Lines[0].Cells.length, 'une case par colonne');
  check(row.Lines[0].Cells.every((c) => !c.Locked && c.Text === '' && c.Box.Width > 10), 'cases modifiables');
  check(row.Lines[0].Cells[0].FontSize > 10, 'taille d\'écriture du tableau');
});

test('Écriture non lue (barrée, manuscrite) : une ligne à part, la ligne du dessus ne mord pas dessus', () => {
  const { n, words } = load('page1');
  const full = newPage({ Id: 'page1' });
  analyze(full, n.image, words);
  eq(0, [...allFields(full)].filter((f) => f.Id.includes('-e')).length, 'tout est lu : aucune ligne en plus');
  const t = full.Tables.find((x) => x.Rows.some((r) => r.Lines.length >= 2));
  const ri = t.Rows.findIndex((r) => r.Lines.length >= 2);
  const missed = t.Rows[ri].Lines[1].Cells[0].Ink;
  const page = newPage({ Id: 'page1' });
  analyze(page, n.image, words.filter((w) => !(w.Box.Y + w.Box.Height / 2 > missed.Y && w.Box.Y + w.Box.Height / 2 < missed.Y + missed.Height && w.Box.X + w.Box.Width / 2 < t.ColumnXs[1])));
  const cy = missed.Y + missed.Height / 2;
  const tt = page.Tables.find((x) => x.RowYs[0] <= cy && x.RowYs[x.RowYs.length - 1] > cy);
  const row = tt.Rows.find((r, k) => tt.RowYs[k] <= cy && tt.RowYs[k + 1] > cy);
  const ink = row.Lines.find((l) => l.Cells.some((f) => f.Id.includes('-e')));
  check(!!ink, 'écriture non lue : une ligne');
  const c0 = ink.Cells[0];
  check(c0.Ink.Width > 0 && c0.Ink.Y < missed.Y + missed.Height && c0.Ink.Y + c0.Ink.Height > missed.Y, 'son encre est dans la case');
  check(c0.Box.Y <= c0.Ink.Y && c0.Box.Y + c0.Box.Height >= c0.Ink.Y + c0.Ink.Height, 'la case couvre l\'encre');
  const i = row.Lines.indexOf(ink);
  check(i > 0 && row.Lines[i - 1].Cells.every((f) => f.Box.Y + f.Box.Height <= c0.Box.Y + 0.5), 'la ligne du dessus ne mord pas dessus');
  check(!c0.Locked && c0.Text === '', 'case vide, modifiable');
});

test('Clic sur une écriture sans ligne : elle devient une ligne à cet endroit, qui la couvre', () => {
  const { n, words } = load('page1');
  const page = newPage({ Id: 'page1' });
  analyze(page, n.image, words);
  const t = page.Tables.find((x) => x.Rows.some((r) => r.Lines.length >= 2));
  const ri = t.Rows.findIndex((r) => r.Lines.length >= 2);
  const ink = t.Rows[ri].Lines[1].Cells[0].Ink;
  t.Rows[ri].Lines.splice(1, 1);
  const c = clusterAt(n.image, t.ColumnXs, Math.trunc(t.RowYs[ri]), Math.trunc(t.RowYs[ri + 1]), Math.trunc(ink.Y + ink.Height / 2));
  check(!!c, 'écriture trouvée sous le clic');
  const line = addInkLineAt(page, t, ri, c.top, c.bottom, c.inks);
  check(line && t.Rows[ri].Lines.indexOf(line) === 1, 'nouvelle ligne à sa place dans la rangée');
  const b = line.Cells[0].Box;
  check(b.Y <= ink.Y + 1 && b.Y + b.Height >= ink.Y + ink.Height - 1, 'la case couvre l\'écriture');
  check(t.Rows[ri].Lines[0].Cells.every((f) => f.Box.Y + f.Box.Height <= b.Y + 0.5), 'la ligne du dessus ne mord pas dessus');
  const ids = [...allFields(page)].map((f) => f.Id);
  check(line.Cells.every((f) => f.Id.startsWith('page1-c')) && new Set(ids).size === ids.length, 'identifiants uniques');
});

test('Lots à 0 : pas de numéro, après le dernier lot dans le .txt', () => {
  const p = threePages();
  numberLots(p, 1);
  const objs = [...objectLines(p)].map((o) => o.line);
  setLot(p, objs[3], '0');
  fillLotsAutomatically(p);
  check(isZeroLot(objs[3]), 'zéro');
  eq('5', objs[4].Lot, 'synchroniser ne renumérote pas');
  numberLots(p, 1);
  eq('4', objs[4].Lot, 'Renuméroter tout : le 0 ne prend pas de numéro');
  let l = lines(p);
  const tot = () => l.findIndex((x) => x.includes('TOTAL STOCK'));
  eq('0\t2 rolls en métal\t60\t30', l[tot() - 1], 'à la fin de sa partie, juste avant TOTAL STOCK');
  eq(1, l.filter((x) => x.includes('2 rolls en métal')).length, 'retiré de sa place');
  const comp = p.Pages[0].Tables[0].Rows.flatMap((r) => r.Lines).find((x) => x.Cells[0].Text.startsWith('1 compresseur'));
  setLot(p, comp, '0');
  l = lines(p);
  check(l[tot() - 2].startsWith('0\t1 compresseur') && l[tot() - 1] === '\tCD3+ +/- 14130 heures', 'objet et sa suite');
});

test('Rangée qui grandit puis revient', () => {
  const page = analyzePage('page1');
  const round = (s) => s.replace(/-?\d+\.\d+/g, (m) => String(Math.round(parseFloat(m) * 1e6) / 1e6));
  const before = round(JSON.stringify(page));
  const ls = page.Tables[0].Rows.flatMap((r) => r.Lines);
  const line = ls.find((x) => x.Cells[0].Text === '2 rolls en métal');
  const next = ls[ls.indexOf(line) + 1];
  const y = next.Cells[0].Box.Y, h = page.Height;
  check(setExtra(page, line, 40), 'agrandie');
  eq(y + 40, next.Cells[0].Box.Y, 'la suite descend');
  eq(h + 40, page.Height, 'page plus longue');
  setExtra(page, line, 0);
  eq(before, round(JSON.stringify(page)), 'revenue à l\'origine');
  const img = load('page1').n.image;
  setExtra(page, line, 30);
  const big = stretch(img, page);
  eq(img.h + 30, big.h, 'image allongée');
  const at = line.ExtraAt;
  check(img.data.subarray(at * img.w).every((v, i) => v === big.data[(at + 30) * img.w + i]), 'bas décalé intact');
  check(extraFor(line, line.Cells[0], 3, 20) > 30, 'trois lignes');
});

test('Nom de fichier iPhone (décomposé) réparé', () => {
  eq('BEENDHI prisé.pdf', repairName('BEENDHI prisÃ©.pdf'.normalize('NFD')), 'réparation');
});

test('Texte barré : suit la saisie, se retire, .txt inchangé', () => {
  const p = threePages();
  const l0 = lines(p);
  const f = p.Pages[0].Tables[0].Rows.flatMap((r) => r.Lines).find((x) => x.Cells[0].Text.includes('distributeur papier')).Cells[0];
  const a = f.Text.indexOf('+ 1');
  toggleStrike(f, a, f.Text.length, 'red');
  check(isStruck(f, a, f.Text.length) && !isStruck(f, 0, a), 'morceau barré');
  eq(l0.join('|'), lines(p).join('|'), '.txt inchangé');
  let old = f.Text; f.Text = 'Lot : ' + old; adjustStrikes(f, old, f.Text);
  eq('+ 1 distributeur papier', f.Text.substr(f.Strikes[0].Start, f.Strikes[0].Length), 'trait décalé');
  old = f.Text; f.Text = old.replace('distributeur papier', 'papier'); adjustStrikes(f, old, f.Text);
  eq('+ 1 papier', f.Text.substr(f.Strikes[0].Start, f.Strikes[0].Length), 'raccourci');
  toggleStrike(f, f.Strikes[0].Start, f.Strikes[0].Start + f.Strikes[0].Length, 'red');
  eq(0, f.Strikes.length, 'retiré');
});

test('Projet d\'une version précédente : rangée de total vide rendue modifiable', () => {
  const page = analyzePage('page5');
  page.Tables[0].Rows[5].Lines = [];
  upgradePage(page);
  const l = page.Tables[0].Rows[5].Lines;
  eq(1, l.length, 'une ligne ajoutée');
  check(l[0].Cells.length === 3 && l[0].Cells.every((c) => c.Box.Width > 10 && c.Id), 'cases modifiables');
  upgradePage(page);
  eq(1, page.Tables[0].Rows[5].Lines.length, 'pas en double');
});

// ---------- Mise en page : lots 0 en fin, rangées déplacées ----------

const fromPages = (names) => { const p = newProject(); for (const n of names) p.Pages.push(analyzePage(n)); return p; };
const findLine = (pg, t) => pg.Tables.flatMap((x) => x.Rows).flatMap((r) => r.Lines).find((l) => l.Cells[0].Text === t);
/** Scénario partagé avec la version Windows (commande export-arrange). */
function arrangeScenario() {
  const p = fromPages(['page1', 'page5']);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  setLot(p, findLine(p.Pages[0], '2 rolls en métal'), '0');
  setLot(p, findLine(p.Pages[0], '1 gazelle TULESCA inox'), '0');
  setLot(p, findLine(p.Pages[1], 'CARTONNAGE'), '0');
  p.Pages[1].Tables[2].RowOrder = [0, 2, 1, 3];   // « Appartient à Orange » monté au-dessus de VDM
  findLine(p.Pages[1], 'EN COURS DE FABRICATION').Cells[1].Text = '150';
  return p;
}
function composeAll(p, imageOf) {
  const plan = planArrangement(p);
  const imgs = p.Pages.map((pg) => imageOf(pg));
  return { plan, out: p.Pages.map((pg, k) => composePage(p, plan, k, imgs[k],
    new Map(plan.pages[k].pieces.filter((x) => x.kind === 'unit').map((x) => [x.unit, unitCrop(x.unit, imgs[x.unit.p])])))) };
}

test('Lot 0 : la ligne quitte sa place et passe à la fin de sa partie, avant sa ligne TOTAL (écran et image)', () => {
  const p = arrangeScenario();
  const plan = planArrangement(p);
  eq(3, plan.units.length, 'trois objets déplacés');
  eq('1,0,4', [plan.dest.p, plan.dest.ti, plan.dest.r].join(','), 'après « PRODUITS FINIS », juste avant « TOTAL STOCK »');
  check(plan.units[1].title && !plan.units[1].whole, 'gazelle : objet seul + valeurs du titre');
  const h0 = p.Pages[0].Height, h1 = p.Pages[1].Height;
  const cut = plan.units.filter((u) => u.p === 0).reduce((s, u) => s + u.bottom - u.top, 0);
  eq(h0 - cut, plan.pages[0].height, 'page 1 raccourcie');
  const add = plan.units.reduce((s, u) => s + u.height, 0) - plan.units.filter((u) => u.p === 1).reduce((s, u) => s + u.bottom - u.top, 0);
  eq(h1 + add, plan.pages[1].height, 'page 5 allongée');
  const v0 = viewOf(p, plan, 0), v1 = viewOf(p, plan, 1);
  check(!v0.lines.some((l) => l.line.Cells[0].Text === '2 rolls en métal'), 'retirée de la page 1');
  const moved = v1.lines.filter((l) => l.moved && !l.carriedOnly).map((l) => l.line.Cells[0].Text);
  eq('2 rolls en métal|1 gazelle TULESCA inox|CARTONNAGE|42057 € à l\'achat HT', moved.join('|'), 'recollées en fin, dans l\'ordre');
  const gaz = v1.lines.find((l) => l.line.Cells[0].Text === '1 gazelle TULESCA inox');
  const vals = v1.lines.find((l) => l.carriedOnly);
  check(Math.abs(vals.cells[0].box.Y + vals.cells[0].box.Height / 2 - (gaz.cells[0].box.Y + gaz.cells[0].box.Height / 2)) < 12, 'valeurs du titre à la hauteur de l\'objet');
  const lavage = v0.lines.find((l) => l.line.Cells[0].Text === 'SALLE LAVAGE :');
  eq(1, lavage.cells.length, 'le titre reste, sans ses valeurs');
  const { out } = composeAll(p, (pg) => drawLotColumns(load(pg.Id).n.image, pg));
  const src = drawLotColumns(load('page1').n.image, p.Pages[0]);
  const u = plan.units[0];
  // Sous la rangée retirée : l'image d'origine, remontée de sa hauteur.
  const y = u.bottom + 40, w = src.w;
  check(src.data.subarray(y * w, (y + 1) * w).every((v, i) => v === out[0].data[(y - (u.bottom - u.top)) * w + i]), 'la suite remonte intacte');
  check(pageArranged(p, plan, 0) && pageArranged(p, plan, 1), 'pages recomposées');
  // Le numéro repris : tout revient.
  setLot(p, findLine(p.Pages[0], '2 rolls en métal'), '4');
  setLot(p, findLine(p.Pages[0], '1 gazelle TULESCA inox'), '28');
  setLot(p, findLine(p.Pages[1], 'CARTONNAGE'), '31');
  p.Pages[1].Tables[2].RowOrder = null;
  const back = planArrangement(p);
  eq(0, back.units.length, 'plus rien à déplacer');
  check(!pageArranged(p, back, 0) && !pageArranged(p, back, 1), 'pages d\'origine');
});

test('Lot 0 : total mal lu reconnu ; endroit choisi à la main (poignée) ; oublié quand le lot revient', () => {
  const line = (t) => ({ Kind: 'Article', Cells: [{ Text: t }] });
  check(looksLikeTotal(line('TOTAT. MOBILIER')) && looksLikeTotal(line('TOTAE aan marET')) && looksLikeTotal(line('TOTAL STOCK')), 'totaux mal lus');
  check(!looksLikeTotal(line('2 rolls en métal')) && !looksLikeTotal(line('TOTEM lumineux')), 'pas les objets');
  const p = fromPages(['page1', 'page5']);
  createEmptyLots(p); fillLotsAutomatically(p);
  const a = p.Pages[0], rolls = findLine(a, '2 rolls en métal'), distrib = findLine(a, '2 distributeurs de savon + 1 distributeur papier');
  setLot(p, rolls, '0');
  rolls.EndAt = { Page: 'page1', Line: distrib.Cells[0].Id };
  const plan = planArrangement(p);
  eq('0,0', [plan.moving[0].dest.p, plan.moving[0].dest.ti].join(','), 'page 1');
  check(plan.moving[0].dest.table.Rows[plan.moving[0].dest.r].Lines.includes(distrib), 'juste après « 2 distributeurs »');
  const v = viewOf(p, plan, 0);
  const y = (l) => v.lines.find((e) => e.line === l).cells[0].box.Y;
  check(y(rolls) > y(distrib), 'affiché sous « 2 distributeurs »');
  check(v.tables[0].units.length === 1, 'poignée du lot 0 sur cette page');
  eq(String(lines(p).findIndex((x) => x.includes('2 distributeurs')) + 1), String(lines(p).findIndex((x) => x.startsWith('0\t2 rolls'))), '.txt : juste après aussi');
  setLot(p, rolls, '4');
  check(!rolls.EndAt, 'remis dans la vente : endroit oublié');
});

test('Rangée déplacée à la main : ordre du .txt, des lots et de l\'image', () => {
  const p = fromPages(['page1']);
  numberLots(p, 1);
  const t = p.Pages[0].Tables[0];
  const order = [...Array(t.Rows.length).keys()];
  order.splice(2, 1); order.splice(5, 0, 2); // « aspirateur » descend sous « distributeurs »
  t.RowOrder = order;
  const l = lines(p);
  check(l.findIndex((x) => x.includes('aspirateur')) > l.findIndex((x) => x.includes('distributeurs')), '.txt dans le nouvel ordre');
  fillLotsAutomatically(p);
  eq('2', findLine(p.Pages[0], '1 aspirateur KARSHER WDS cuve en inox').Lot, 'synchroniser garde son numéro');
  numberLots(p, 1);
  eq('5', findLine(p.Pages[0], '1 aspirateur KARSHER WDS cuve en inox').Lot, 'Renuméroter tout : selon l\'ordre affiché');
  const img = load('page1').n.image;
  const { plan, out } = composeAll(p, () => img);
  eq(img.h, out[0].h, 'même hauteur');
  const strip = (r) => [Math.round(t.RowYs[r]) - 2, Math.round(t.RowYs[r + 1]) - 2];
  const [a0, a1] = strip(2), [e0] = strip(6);
  const moved = plan.pages[0].pieces.find((pc) => pc.y0 === a0);
  eq(e0 - (a1 - a0), moved?.dst, 'rangée posée sous « distributeurs »');
  check(img.data.subarray(a0 * img.w, a1 * img.w).every((v, i) => v === out[0].data[moved.dst * img.w + i]), 'pixels de la rangée intacts');
});

// ---------- Totaux ----------

test('Totaux : recalculés (écarts, lots 0 retirés), saisie à la main, Recalculer', () => {
  eq(4455000, parseAmount('44 550'), 'lecture');
  eq(550000, parseAmount('S 500'), 'lecture OCR');
  eq(0, parseAmount('mémoire'), 'mémoire');
  eq('198 310', formatAmount(19831000), 'écriture');
  const p = fromPages(['page5']);
  const rows = [['', 'exploitation', 'réalisation'], ['II - STOCK', '44 550', '9 000'], ['TOTAL GENERAL', '44 550', '9 000']];
  p.Pages.push(buildDataPage('recap.csv', rows));
  const total = findLine(p.Pages[0], 'TOTAL STOCK');
  const recap = findLine(p.Pages[1], 'II - STOCK'), general = findLine(p.Pages[1], 'TOTAL GENERAL');
  eq(0, recomputeTotals(p).length, 'rien ne change sans modification');
  findLine(p.Pages[0], 'CARTONNAGE').Cells[1].Text = '17 000';
  recomputeTotals(p);
  eq('45 550', total.Cells[1].Text, 'total de la rubrique');
  eq('45 550', recap.Cells[1].Text, 'récapitulatif');
  eq('45 550', general.Cells[1].Text, 'total général');
  createEmptyLots(p);
  setLot(p, findLine(p.Pages[0], 'PRODUITS FINIS'), '0');
  recomputeTotals(p, planArrangement(p));
  eq('42 050', total.Cells[1].Text, 'lot 0 retiré du total');
  eq('8 000', total.Cells[2].Text, 'autre colonne');
  total.Cells[1].Text = '50 000'; total.Cells[1].Manual = true;
  recomputeTotals(p);
  eq('50 000', total.Cells[1].Text, 'tapé à la main : gardé');
  eq('50 000', recap.Cells[1].Text, 'le récapitulatif suit le total tapé');
  total.Cells[1].Manual = false;
  recomputeTotals(p, planArrangement(p));
  eq('42 050', total.Cells[1].Text, 'Recalculer');
});

// ---------- Lignes ajoutées (Dupliquer, Séparer ici) ----------

const roundJson = (o) => JSON.stringify(o).replace(/,"LotSlot":false/g, '').replace(/-?\d+\.\d+/g, (m) => String(Math.round(parseFloat(m) * 1e6) / 1e6));
const allOf = (pg) => pg.Tables.flatMap((x) => x.Rows).flatMap((r) => r.Lines);

test('Dupliquer une ligne : rangée ajoutée juste en dessous, la suite descend, rien d\'autre ne change', () => {
  const p = fromPages(['page1']);
  const page = p.Pages[0], t = page.Tables[0];
  const before = roundJson(page), txt = lines(p);
  const rolls = findLine(page, '2 rolls en métal'), next = findLine(page, '2 distributeurs de savon + 1 distributeur papier');
  const y = next.Cells[0].Box.Y, n = t.Rows.length, h = page.Height, base = baseHeight(page);
  check(canCopyLine(page, rolls) && !canCopyLine(page, findLine(page, 'I - MOBILIER ET MATERIEL')), 'pas l\'en-tête');
  const copy = copyLine(page, rolls);
  const H = page.Height - h;
  check(H > 20 && H < 80, `hauteur de la rangée (${H})`);
  eq(n + 1, t.Rows.length, 'une rangée de plus');
  eq(copy, t.Rows[5].Lines[0], 'juste sous la ligne copiée');
  eq('2 rolls en métal|60|30', copy.Cells.map((c) => c.Text).join('|'), 'copie du texte et des valeurs');
  eq(y + H, next.Cells[0].Box.Y, 'la suite descend');
  eq(base, baseHeight(page), 'image d\'origine inchangée');
  eq(t.Rows.length + 1, t.RowYs.length, 'filets');
  const l = lines(p);
  eq(txt.length + 1, l.length, 'une ligne de plus dans le .txt');
  const k = l.indexOf('2 rolls en métal\t60\t30');
  eq('2 rolls en métal\t60\t30', l[k + 1], 'copie juste après');
  eq(txt.join('\n'), l.filter((_, i) => i !== k + 1).join('\n'), 'le reste du .txt identique');
  // Image : la rangée ajoutée reprend les pixels de la ligne, le bas est décalé intact.
  const img = load('page1').n.image, big = stretch(img, page);
  eq(img.h + H, big.h, 'image allongée');
  const yc = Math.round(t.RowYs[6]) - 2;
  check(img.data.subarray((yc - H) * img.w).every((v, i) => v === big.data[yc * img.w + i]), 'bas décalé intact');
  const src = Math.round(rolls.Cells[0].Ink.Y), dst = Math.round(copy.Cells[0].Ink.Y), x0 = Math.ceil(t.ColumnXs[0]), x1 = Math.floor(t.ColumnXs[3]);
  for (let yy = 0; yy < rolls.Cells[0].Ink.Height; yy++)
    for (let x = x0; x < x1; x++) if (big.data[(src + yy) * img.w + x] !== big.data[(dst + yy) * img.w + x]) throw new Error(`pixel (${x}, ${dst + yy}) différent de l'original`);
  // Lots : une case de plus, vide ; « Synchroniser » numérote dans l'ordre.
  createEmptyLots(p);
  check(copy.LotSlot && copy.Lot === '', 'case de lot vide');
  fillLotsAutomatically(p);
  eq(String(+rolls.Lot + 1), copy.Lot, 'numéro suivant');
  eq(String(+rolls.Lot + 2), next.Lot, 'la suite repart de lui');
  // Supprimer la ligne ajoutée : tout revient exactement.
  clearLots(p);
  check(addedRowOf(page, copy) && !addedRowOf(page, rolls), 'rangée ajoutée reconnue');
  check(removeAddedRow(page, copy), 'supprimée');
  eq(before, roundJson({ ...page, Inserts: undefined }).replace(',"Inserts":[]', ''), 'page revenue à l\'origine');
  eq(0, totalExtra(page), 'plus de bande');
});

test('Séparer ici : la ligne devient une rangée à part, avec sa case de lot', () => {
  const p = fromPages(['page1']);
  const page = p.Pages[0], t = page.Tables[0];
  const before = roundJson(page), txt = lines(p);
  const comp = findLine(page, '1 compresseur à vis ATLASCAPCO avec cuve 250L + 1 sécheur ATLASCAPCO'), cd3 = findLine(page, 'CD3+ +/- 14130 heures');
  check(!canSplit(page, comp) && canSplit(page, cd3), 'pas sur la 1re ligne de la rangée');
  const n = t.Rows.length, h = page.Height, y = cd3.Cells[0].Box.Y;
  check(splitAt(page, cd3), 'séparée');
  eq(n + 1, t.Rows.length, 'une rangée de plus');
  eq(5, page.Height - h, 'un filet de plus');
  eq(y + 5, cd3.Cells[0].Box.Y, 'la ligne descend du filet');
  check(t.Rows[15].Lines.length === 1 && t.Rows[16].Lines[0] === cd3, 'rangées');
  eq(txt.join('\n'), lines(p).join('\n'), '.txt identique (sans lots)');
  createEmptyLots(p);
  check(comp.LotSlot && cd3.LotSlot, 'chaque rangée a sa case de lot');
  // Le filet tracé est celui du tableau.
  const img = load('page1').n.image, big = stretch(img, page);
  const f = Math.round(t.RowYs[16]) - 2, g = Math.round(t.RowYs[15]) - 2, mid = Math.round((t.ColumnXs[0] + t.ColumnXs[1]) / 2);
  for (let k = 0; k < 5; k++) eq(big.data[(g + k) * img.w + mid], big.data[(f + k) * img.w + mid], `filet, rangée ${k}`);
  clearLots(p);
  check(removeAddedRow(page, cd3), 'remise dans la rangée du dessus');
  eq(before, roundJson({ ...page, Inserts: undefined }).replace(',"Inserts":[]', ''), 'page revenue à l\'origine');
});

test('Séparer ici dans un texte tapé sur plusieurs lignes : la suite part dans une rangée en dessous', () => {
  const p = fromPages(['page1']);
  const page = p.Pages[0];
  const rolls = findLine(page, '2 rolls en métal');
  rolls.Cells[0].Text = '2 rolls en métal\nLOT 6 : 1 table de travail';
  const copy = splitTypedText(page, rolls, 1);
  check(copy !== null, 'rangée créée');
  eq('2 rolls en métal|60|30', rolls.Cells.map((c) => c.Text).join('|'), 'texte du dessus');
  eq('LOT 6 : 1 table de travail||', copy.Cells.map((c) => c.Text).join('|'), 'suite du texte, prix à taper');
  check(lines(p).includes('LOT 6 : 1 table de travail'), 'dans le .txt');
});

test('Ligne dupliquée : ses montants comptent dans les totaux ; rangées déplacées, lot 0', () => {
  const p = fromPages(['page5']);
  const page = p.Pages[0];
  const total = findLine(page, 'TOTAL STOCK'), carton = findLine(page, 'CARTONNAGE');
  const t = page.Tables.find((x) => x.Rows.some((r) => r.Lines.includes(carton)));
  t.RowOrder = [0, 2, 1, 3, 4, 5];
  const copy = copyLine(page, carton);
  eq('0,2,3,1,4,5,6', t.RowOrder.join(','), 'ordre d\'affichage : la copie suit sa ligne');
  recomputeTotals(p);
  eq('60 550', total.Cells[1].Text, 'copie ajoutée au total');
  eq('14 000', total.Cells[2].Text, 'autre colonne');
  carton.Cells[1].Text = '8 000'; copy.Cells[1].Text = '8 000';
  recomputeTotals(p);
  eq('44 550', total.Cells[1].Text, 'partagé en deux : total inchangé');
  createEmptyLots(p);
  fillLotsAutomatically(p);
  setLot(p, copy, '0');
  recomputeTotals(p, planArrangement(p));
  eq('36 550', total.Cells[1].Text, 'copie au lot 0 retirée');
  check(removeAddedRow(page, copy), 'supprimée');
  eq('0,2,1,3,4,5', t.RowOrder.join(','), 'ordre rétabli');
});

/** Scénario partagé avec la version Windows (commande export-rows) : copies, copie de copie, séparations, bandes. */
function rowsScenario() {
  const p = fromPages(['page1', 'page5']);
  const a = p.Pages[0], b = p.Pages[1];
  const rolls = copyLine(a, findLine(a, '2 rolls en métal'));
  copyLine(a, rolls);
  splitAt(a, findLine(a, 'CD3+ +/- 14130 heures'));
  const carton = findLine(b, 'CARTONNAGE');
  const copy = copyLine(b, carton);
  carton.Cells[1].Text = '8 000'; copy.Cells[1].Text = '8 000';
  copy.Cells[0].Text = 'CARTONNAGE (2e lot)';
  setExtra(b, copy, 37);
  copyLine(b, copy);
  splitAt(b, findLine(b, '42057 € à l\'achat HT'));
  setExtra(a, findLine(a, '2 souffiants STANLEY'), 25);
  const vest = findLine(a, '2 vestiaires avec 1 porte en métal');
  vest.Cells[0].Text = '2 vestiaires avec 1 porte en métal\nLOT 6 : 1 table de travail';
  splitTypedText(a, vest, 1).Cells[1].Text = '20';
  addBlankLine(a, findLine(a, '1 diable à plateau à roulettes'), true).Cells[0].Text = 'Ajoutée au-dessus';
  const dans = findLine(a, "DANS L'ENTREPOT");
  splitBelow(a, dans);
  trimRow(a, dans);
  trimRow(a, findLine(a, '2 laves main en inox + 1 sanibroyeur SPEED'));
  copyLine(a, dans);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  recomputeTotals(p, planArrangement(p));
  return p;
}

test('Lignes ajoutées : scénario complet cohérent', () => {
  const p = rowsScenario();
  for (const page of p.Pages) {
    const img = stretch(load(page.Id).n.image, page);
    eq(page.Height, img.h, `hauteur ${page.Id}`);
    for (const t of page.Tables) if (t.HasGrid) eq(t.Rows.length + 1, t.RowYs.length, 'filets');
  }
  eq('52 550', findLine(p.Pages[1], 'TOTAL STOCK').Cells[1].Text, 'total : 16 000 partagé en 8 000 + 8 000, plus la copie de la copie');
});

test('Ligne vide au-dessus / en dessous : rangée complète, case de lot vide, défaite exactement', () => {
  const p = fromPages(['page5']);
  const page = p.Pages[0];
  const before = roundJson(page);
  const produits = findLine(page, 'PRODUITS FINIS'), total = findLine(page, 'TOTAL STOCK');
  const t = page.Tables.find((x) => x.Rows.some((r) => r.Lines.includes(produits)));
  const n = t.Rows.length;
  const below = addBlankLine(page, produits);
  eq(n + 1, t.Rows.length, 'une rangée de plus');
  const rb = t.Rows.findIndex((r) => r.Lines.includes(below));
  check(t.Rows[rb - 1].Lines.includes(produits) && t.Rows[rb + 1].Lines.includes(total), 'entre PRODUITS FINIS et TOTAL STOCK');
  check(below.Cells.every((c) => c.Text === '' && c.OriginalText === ''), 'cases vides');
  createEmptyLots(p);
  check(below.LotSlot, 'case de lot (vide) sur la ligne vide');
  check(!total.LotSlot, 'pas sur le total');
  const above = addBlankLine(page, produits, true);
  const ra = t.Rows.findIndex((r) => r.Lines.includes(above));
  check(t.Rows[ra + 1].Lines.includes(produits), 'juste au-dessus');
  resyncLots(p);
  check(above.LotSlot, 'case de lot au-dessus aussi');
  fillLotsAutomatically(p);
  eq(+produits.Lot - 1, +above.Lot, 'numérotée avant');
  eq(+produits.Lot + 1, +below.Lot, 'numérotée après');
  below.Cells[1].Text = '1 000';
  recomputeTotals(p);
  eq('45 550', total.Cells[1].Text, 'prix tapé ajouté au total');
  check(!addBlankLine(page, findLine(page, 'II - STOCK')), 'pas sur l\'en-tête');
  const img = load('page5').n.image, big = stretch(img, page);
  eq(page.Height, big.h, 'image');
  clearLots(p);
  below.Cells[1].Text = '';
  removeAddedRow(page, above); removeAddedRow(page, below);
  recomputeTotals(p);
  eq(before, roundJson({ ...page, Inserts: undefined }).replace(',"Inserts":[]', '').replace(/,"LotsOff":false/g, ''), 'page revenue à l\'origine');
});

test('Lots page par page : seules les pages cochées ont des numéros', () => {
  const p = threePages();
  p.Pages.push(buildDataPage('signature.csv', [['Fait à Valence', 'le 23/03/26'], ['Signature', '']]));
  const choices = p.Pages.map((pg) => lotTables(pg));
  check(choices[0].some((x) => x.objects) && choices[2].some((x) => x.objects), 'pages d\'objets proposées');
  const chosen = new Set(choices[0].map((x) => x.table));
  setLotTables(p, chosen);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  const pagesWith = new Set([...objectLines(p)].map((o) => p.Pages.indexOf(o.page)));
  eq('0', [...pagesWith].join(','), 'seulement la page 1');
  check([...linesOf(p.Pages[1])].every((l) => !l.LotSlot && !l.Lot), 'page 2 sans case');
  const l1 = lines(p);
  check(l1.some((x) => x.startsWith('1\t')), 'numéros dans le .txt');
  // Ajouter la page 3 (un seul de ses tableaux) : les numéros déjà tapés restent.
  const first = [...objectLines(p)][0].line.Lot;
  chosen.add(choices[2][0].table);
  setLotTables(p, chosen);
  eq(first, [...objectLines(p)][0].line.Lot, 'numéros gardés');
  check([...objectLines(p)].some((o) => o.page === p.Pages[2]) && [...objectLines(p)].every((o) => o.page !== p.Pages[2] || o.table === choices[2][0].table), 'un seul tableau de la page 3');
  setLotTables(p, new Set());
  check(!lotsActive(p), 'plus aucun lot');
});

test('Recadrer garde les numéros de lot et les corrections des lignes retrouvées', () => {
  const p = fromPages(['page1']);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  const old = p.Pages[0];
  const rolls = findLine(old, '2 rolls en métal');
  setLot(p, rolls, '42');
  rolls.Cells[1].Text = '70';
  const fresh = analyzePage('page1');
  const kept = carryOver(old, fresh);
  check(kept > 25, `lignes retrouvées (${kept})`);
  p.Pages[0] = fresh;
  resyncLots(p);
  const again = findLine(fresh, '2 rolls en métal');
  eq('42', again.Lot, 'numéro gardé');
  eq('70', again.Cells[1].Text, 'correction gardée');
  eq(findLine(old, '1 table pliante').Lot, findLine(fresh, '1 table pliante').Lot, 'les autres numéros aussi');
});

test('Cadrage : un scan dont le tableau touche les bords reste en page entière', () => {
  const w = 800, h = 1100, img = raster(w, h, 1, new Uint8ClampedArray(w * h).fill(250));
  const line = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) img.data[y * w + x] = 20; };
  for (let y = 60; y < h; y += 40) line(40, y, w - 1, y + 1);            // rangées jusqu'au bas de la feuille
  for (const x of [40, 600, 700, w - 3]) line(x, 60, x + 1, h - 1);       // filets jusqu'au bord droit
  const q = detectPage(img);
  eq(`0,0 ${w - 1},${h - 1}`, `${q.TopLeft.X},${q.TopLeft.Y} ${q.BottomRight.X},${q.BottomRight.Y}`, 'page entière');
  const photo = load('page1');
  check(photo.n.crop.TopLeft.X > 5, 'une photo sur fond sombre est toujours recadrée');
});

test('Supprimer une ligne existante : retirée de la page, du .txt, des totaux et des lots ; ↶ la remet', () => {
  const p = fromPages(['page1', 'page5']);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  const a = p.Pages[0];
  const rolls = findLine(a, '2 rolls en métal'), next = findLine(a, '2 distributeurs de savon + 1 distributeur papier');
  const before = lines(p), lotNext = next.Lot, h = planArrangement(p).pages[0].height;
  rolls.Deleted = true;
  const plan = planArrangement(p);
  const l = lines(p);
  eq(before.length - 1, l.length, 'une ligne de moins dans le .txt');
  check(!l.some((x) => x.includes('2 rolls en métal')), 'absente du .txt');
  eq(lotNext, next.Lot, 'les autres numéros ne bougent pas');
  check(plan.pages[0].height < h, 'la page raccourcit (la suite remonte)');
  check(!viewOf(p, plan, 0).lines.some((e) => e.line === rolls), 'plus affichée');
  resyncLots(p);
  check(!rolls.LotSlot && rolls.Lot === '4', 'plus de case de lot (numéro gardé si on la remet)');
  // Ligne au milieu d'une rangée (avec sa suite) : « compresseur » et « CD3+ » partent ensemble.
  const comp = findLine(a, '1 compresseur à vis ATLASCAPCO avec cuve 250L + 1 sécheur ATLASCAPCO');
  comp.Deleted = true;
  check(!lines(p).some((x) => x.includes('CD3+')), 'la suite part avec');
  // Totaux : montant retiré.
  const b = p.Pages[1], total = findLine(b, 'TOTAL STOCK');
  findLine(b, 'CARTONNAGE').Deleted = true;
  recomputeTotals(p, planArrangement(p));
  eq('28 550', total.Cells[1].Text, 'montant retiré du total');
  rolls.Deleted = false; comp.Deleted = false; findLine(b, 'CARTONNAGE').Deleted = false;
  resyncLots(p);
  recomputeTotals(p, planArrangement(p));
  eq(before.join('\n'), lines(p).join('\n'), 'remise');
  eq('44 550', total.Cells[1].Text, 'total revenu');
});

test('Lots de fin sur une page dédiée : insérée où on veut, même mise en page, nouvelle page si pleine', () => {
  const p = fromPages(['page1', 'page5']);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  p.EndLots = { Mode: 'page', AfterId: 'page1' };
  setLot(p, findLine(p.Pages[0], '2 rolls en métal'), '0');
  check(syncEndPages(p), 'page créée');
  eq('page1,END,page5', p.Pages.map((x) => (x.EndLots ? 'END' : x.Id)).join(','), 'entre la page 1 et la page 5 (qui devient la 3)');
  const plan = planArrangement(p);
  eq(1, plan.moving.length, 'un lot 0');
  const end = plan.pages[1];
  eq(0, end.template, 'modèle : la page 1');
  const v = viewOf(p, plan, 1);
  check(v.lines.some((e) => e.line.Cells[0].Text === '2 rolls en métal' && e.moved), 'affiché sur la page dédiée');
  check(!viewOf(p, plan, 0).lines.some((e) => e.line.Cells[0].Text === '2 rolls en métal'), 'parti de la page 1');
  const l = lines(p);
  const k = l.findIndex((x) => x.startsWith('0\t2 rolls'));
  check(k > l.findIndex((x) => x.includes('gazelle')) && k < l.findIndex((x) => x.includes('Liste détaillée')), '.txt : entre les pages');
  // Image : marge, rangée refaite au modèle, filet du bas, même hauteur que la page modèle.
  const imgs = p.Pages.map((pg) => (pg.EndLots ? null : drawLotColumns(load(pg.Id).n.image, pg)));
  const crops = new Map(end.pieces.filter((x) => x.kind === 'unit').map((x) => [x.unit, unitCrop(x.unit, imgs[x.unit.p])]));
  const out = composePage(p, plan, 1, imgs[0], crops);
  eq(p.Pages[0].Height, out.h, 'hauteur de la page modèle');
  // Beaucoup de lots 0 : d'autres pages se créent, à la suite.
  for (const o of [...objectLines(p)]) setLot(p, o.line, '0');
  syncEndPages(p);
  const ends = p.Pages.filter((x) => x.EndLots).length;
  check(ends >= 2, `plusieurs pages de fin (${ends})`);
  eq('page1', p.Pages[0].Id, 'page 1 en tête');
  eq('page5', p.Pages[p.Pages.length - 1].Id, 'page 5 à la fin');
  // Plus aucun lot 0 : les pages dédiées disparaissent.
  fillLotsAutomatically(p);
  for (const o of [...objectLines(p)]) if (isZeroLot(o.line)) setLot(p, o.line, '7');
  syncEndPages(p);
  eq(0, p.Pages.filter((x) => x.EndLots).length, 'pages retirées');
});

test('Ligne TOTAL ajoutée : calcul au-dessus, sur la page, sur des pages au choix, à la main', () => {
  const p = fromPages(['page1', 'page5']);
  const b = p.Pages[1];
  const produits = findLine(b, 'PRODUITS FINIS');
  const t = addTotalLine(b, produits, { Mode: 'above' });
  recomputeTotals(p);
  eq('TOTAL|44 550|9 000', t.Cells.map((c) => c.Text).join('|'), 'lignes au-dessus (rubrique STOCK)');
  eq('44 550', findLine(b, 'TOTAL STOCK').Cells[1].Text, 'le total imprimé ne change pas');
  findLine(b, 'CARTONNAGE').Cells[1].Text = '6 000';
  recomputeTotals(p);
  eq('34 550', t.Cells[1].Text, 'recalculé tout seul');
  eq('34 550', findLine(b, 'TOTAL STOCK').Cells[1].Text, 'le total imprimé suit aussi');
  t.TotalScope = { Mode: 'pages', Pages: ['page1'], Auto: true };
  recomputeTotals(p);
  const sum1 = p.Pages[0].Tables.flatMap((x) => x.Rows).flatMap((r) => r.Lines).filter((x) => x.Kind === 'Article' || x.Kind === 'Titre')
    .reduce((s, x) => s + (parseAmount(x.Cells[1]?.Text) ?? 0), 0);
  eq(formatAmount(sum1), t.Cells[1].Text, 'page 1 seulement');
  t.TotalScope.Auto = false; t.Cells[1].Text = '';
  recomputeTotals(p);
  eq('', t.Cells[1].Text, 'à taper soi-même');
  check(lines(p).some((x) => /^TOTAL\t\t\d+$/.test(x)), 'dans le .txt');
  const t0 = p.Pages[0].Tables[0], anchor = lastObjectLine(p.Pages[0]);
  check(t0.Rows[t0.Rows.length - 1].Lines.includes(anchor), 'appui depuis le menu de la page : la dernière rangée à montants');
});

test('Tracer un trait en dessous d\'une ligne (1re ligne d\'un bloc)', () => {
  const p = fromPages(['page1']);
  const a = p.Pages[0];
  const comp = findLine(a, '1 compresseur à vis ATLASCAPCO avec cuve 250L + 1 sécheur ATLASCAPCO');
  check(canSplitBelow(a, comp) && !canSplitBelow(a, findLine(a, '2 rolls en métal')), 'seulement s\'il y a une ligne dessous');
  const n = a.Tables[0].Rows.length;
  check(splitBelow(a, comp), 'trait tracé');
  eq(n + 1, a.Tables[0].Rows.length, 'deux rangées');
});

test('Page ajoutée : vierge sur le modèle, colonnes, ligne plus haute', () => {
  const p = fromPages(['page1', 'page5']);
  const model = p.Pages[0], img = load('page1').n.image;
  check(canBeModel(model), 'modèle possible');
  const before = buildTxt(p).text;
  const a = addBlankPage(p, model, 2, img, 'aj1');
  check(a && p.Pages.length === 3 && p.Pages[2] === a, 'page ajoutée à la fin');
  eq(baseHeight(model), baseHeight(a), 'même hauteur');
  eq(before, buildTxt(p).text, 'rien de plus dans le .txt');
  const ti = a.Added.Tables.findIndex(Boolean), t = a.Tables[ti], info = a.Added.Tables[ti];
  check(t.Rows.slice(info.Head).flatMap((r) => r.Lines).every((l) => l.Cells.every((c) => c.Text === '')), 'corps vide');
  const blank = blankBase(img, a);
  eq(img.w, blank.w, 'largeur'); eq(img.h, blank.h, 'hauteur');
  const x0 = Math.trunc(t.ColumnXs[0]) + 8, x1 = Math.trunc(t.ColumnXs[1]) - 8;
  let dark = 0, all = 0;
  for (let r = info.Head; r + 1 < t.RowYs.length; r++)
    for (let y = Math.trunc(t.RowYs[r]) + 6; y < Math.trunc(t.RowYs[r + 1]) - 6; y++)
      for (let x = x0; x < x1; x++) { all++; if (blank.data[y * blank.w + x] < 150) dark++; }
  check(all > 0 && dark * 1000 < all, `corps vierge (${dark} sur ${all})`);
  const line = t.Rows[info.Head].Lines[0];
  line.Cells[0].Text = '1 chaise en bois';
  if (line.Cells.length > 1) line.Cells[1].Text = '20';
  check(buildTxt(p).text.includes('1 chaise en bois'), 'ligne tapée dans le .txt');
  const n = t.ColumnXs.length;
  check(addColumn(a, t, 0), 'colonne coupée');
  eq(n + 1, t.ColumnXs.length, 'un filet de plus');
  check(t.Rows.flatMap((r) => r.Lines).every((l) => new Set(l.Cells.map((c) => c.Column)).size === l.Cells.length), 'une case par colonne');
  check(removeColumn(a, t, 1), 'colonnes réunies');
  eq(n, t.ColumnXs.length, 'retour');
  eq('1 chaise en bois', line.Cells[0].Text, 'texte gardé');
  check(!canRemoveColumn(a, t, 0), 'bord gardé');
  line.Tall = 1;
  const H = a.Height;
  setExtra(a, line, tallExtra(line));
  check(a.Height > H, 'ligne plus haute');
  check(addBlankLine(a, t.Rows[info.Head + 1].Lines[0]) !== null, 'ligne vide sous une ligne vide');
  check(rowTrimOf(a, line) === null, 'pas de réduction automatique');
  const b = addBlankPage(p, a, 3, img, 'aj2');
  eq(JSON.stringify(info.Orig), JSON.stringify(b.Added.Tables[ti].Orig), 'mêmes repères');
});

test('Ajouter des lignes : page blanche, 60 lignes, toutes sur la page (elle s\'allonge), même hauteur', () => {
  const p = fromPages(['page1']);
  const img = load('page1').n.image;
  const blank = addBlankPage(p, p.Pages[0], 1, img, 'bl', true);
  const ti = blank.Added.Tables.findIndex(Boolean), t = blank.Tables[ti], head = blank.Added.Tables[ti].Head;
  eq(head + 1, t.Rows.length, 'en-tête et une ligne');
  const h = t.RowYs[t.RowYs.length - 1] - t.RowYs[t.RowYs.length - 2];
  const res = addRows(p, blank, t.Rows[t.Rows.length - 1].Lines[0], 60, { id: 'suite' });
  eq(60, res.added, '60 lignes');
  eq(0, res.pages.length, 'jamais sur une autre page');
  eq(head + 61, t.Rows.length, 'les 60 lignes dans le tableau de la page');
  check(blank.Height > baseHeight(blank), 'page pleine : elle s\'allonge');
  eq(2, p.Pages.length, 'aucune page ajoutée');
  check(t.Rows.slice(head).every((r) => Math.abs(r.Bounds.Height - h) < 1.5), 'même hauteur que la ligne modèle');
});

test('Réduire ne coupe jamais dans le texte (gros bloc, en-tête dont l\'écriture déborde)', () => {
  // Même page que T_Reduire_ne_coupe_jamais_dans_le_texte (Windows) : séparer une ligne du bloc écrasait sa rangée.
  const F = (id, col, text, x, y, w, h, inkY, inkH) => ({ Id: id, Column: col, Text: text, OriginalText: text, Box: { X: x, Y: y, Width: w, Height: h },
    Ink: text ? { X: x + 4, Y: inkY, Width: w / 2, Height: inkH } : Rect.empty(), FontSize: 24, Align: 'Left', Indent: 0, Locked: false, Strikes: [], Colors: [], Manual: false });
  const L = (kind, id, text, y, inkY, inkH) => ({ Kind: kind, KindChosenByUser: false, OutsideTable: false, Lot: '', LotManual: false, NoLot: false, ForceLot: false, Extra: 0, ExtraAt: 0,
    Cells: [F(id + 'a', 0, text, 60, y, 1000, 34, inkY, inkH), F(id + 'b', 1, '', 1070, y, 190, 34, 0, 0)] });
  const table = { Bounds: { X: 60, Y: 100, Width: 1200, Height: 400 }, HasGrid: true, ColumnXs: [60, 1065, 1260], RowYs: [100, 140, 500], Rows: [
    { Bounds: Rect.empty(), Lines: [L('EnTete', 'h', 'V - VEHICULE EN LOCATION', 103, 86, 66)] },
    { Bounds: Rect.empty(), Lines: [L('Article', 'w', 'VASP RENAULT CLIO', 190, 194, 26), L('Article', 'x', 'EN LOCATION CHEZ DIAC', 230, 234, 26), L('Article', 'y', 'N° contrat : F0206246', 270, 274, 26), L('Article', 'z', 'Durée : 36 mois', 310, 314, 26)] },
  ] };
  const page = { Id: 'bloc', Source: 'Image', Width: 1300, Height: 600, Tables: [table], LooseLines: [], LockZones: [], Inserts: [], Rev: 1 };
  const y = table.Rows[1].Lines[2];
  check(splitAt(page, y), 'séparer');
  check(splitBelow(page, y), 'séparer en dessous');
  for (const l of table.Rows.flatMap((r) => r.Lines)) trimRow(page, l);
  for (let r = 0; r + 1 < table.RowYs.length; r++) {
    check(table.RowYs[r + 1] - table.RowYs[r] >= 20, `rangée ${r} pas écrasée (${table.RowYs[r]}–${table.RowYs[r + 1]})`);
    if (r > 0) for (const f of table.Rows[r].Lines.flatMap((l) => l.Cells)) if (!Rect.isEmpty(f.Ink))
      check(f.Ink.Y >= table.RowYs[r] && Rect.bottom(f.Ink) <= table.RowYs[r + 1], `écriture de « ${f.Text} » dans sa rangée`);
  }
  for (const l of table.Rows.flatMap((r) => r.Lines)) untrimRow(page, l);
  removeAddedRow(page, table.Rows[3].Lines[0]);
  removeAddedRow(page, y);
  eq(600, page.Height, 'tout défait : hauteur d\'origine');
  eq(3, table.RowYs.length, 'tout défait : filets d\'origine');
});

test('Ligne vide au milieu d\'un bloc : à l\'endroit touché, une ligne de haut (vidéo 2 du client)', () => {
  const F = (id, col, text, y, inkY) => ({ Id: id, Column: col, Text: text, OriginalText: text, Box: { X: col ? 1070 : 60, Y: y, Width: col ? 190 : 1000, Height: 34 },
    Ink: text ? { X: 64, Y: inkY, Width: 300, Height: 26 } : Rect.empty(), FontSize: 24, Align: 'Left', Indent: 0, Locked: false, Strikes: [], Colors: [], Manual: false });
  const L = (kind, id, text, y, inkY) => ({ Kind: kind, KindChosenByUser: false, OutsideTable: false, Lot: '', LotManual: false, NoLot: false, ForceLot: false, Extra: 0, ExtraAt: 0,
    Cells: [F(id + 'a', 0, text, y, inkY), F(id + 'b', 1, '', y, 0)] });
  const t = { Bounds: { X: 60, Y: 100, Width: 1200, Height: 400 }, HasGrid: true, ColumnXs: [60, 1065, 1260], RowYs: [100, 140, 500], Rows: [
    { Bounds: Rect.empty(), Lines: [L('EnTete', 'h', 'V - VEHICULE EN LOCATION', 103, 106)] },
    { Bounds: Rect.empty(), Lines: [L('Article', 'w', 'VASP RENAULT CLIO', 190, 194), L('Article', 'x', 'EN LOCATION CHEZ DIAC', 230, 234), L('Article', 'y', 'N° contrat : F0206246', 270, 274), L('Article', 'z', 'Durée : 36 mois', 310, 314)] },
  ] };
  const page = { Id: 'bloc', Source: 'Image', Width: 1300, Height: 600, Tables: [t], LooseLines: [], LockZones: [], Inserts: [], Rev: 1 };
  const x = t.Rows[1].Lines[1];
  const below = addBlankLine(page, x);
  const rx = t.Rows.findIndex((r) => r.Lines.includes(x)), rb = t.Rows.findIndex((r) => r.Lines.includes(below));
  eq(rx + 1, rb, 'juste sous la ligne touchée');
  check(t.Rows[rb + 1].Lines[0].Cells[0].Text.startsWith('N° contrat'), 'la suite du bloc vient après');
  check(t.RowYs[rb + 1] - t.RowYs[rb] <= 70, `une ligne de haut (${t.RowYs[rb + 1] - t.RowYs[rb]})`);
  const z = t.Rows.flatMap((r) => r.Lines).find((l) => l.Cells[0].Text.startsWith('Durée'));
  const above = addBlankLine(page, z, true);
  eq(t.Rows.findIndex((r) => r.Lines.includes(z)) - 1, t.Rows.findIndex((r) => r.Lines.includes(above)), 'juste au-dessus de la ligne touchée');
  for (let k = 1; k < t.RowYs.length; k++) check(t.RowYs[k] > t.RowYs[k - 1], 'filets dans l\'ordre');
  eq('EnTete', t.Rows[0].Lines[0].Kind, 'en-tête intact');
});

test('Vieux projet où le 1 était lu « l » : le « + » revient sur les lignes du bloc (vidéo du client)', () => {
  const page = { Id: 'v', Source: 'Image', Width: 1300, Height: 600, LooseLines: [], LockZones: [], Inserts: [], Rev: 0, Tables: [{
    HasGrid: true, ColumnXs: [60, 1065, 1260], RowYs: [100, 400], Bounds: { X: 60, Y: 100, Width: 1200, Height: 300 },
    Rows: [{ Bounds: { X: 60, Y: 100, Width: 1200, Height: 300 }, Lines: ['BUREAU 4', 'l caisson en bois beige à 2 tiroirs', 'I caisson à roulettes à 3 tiroirs'].map((t, i) => ({
      Kind: 'Article', KindChosenByUser: false, OutsideTable: false, Lot: i === 0 ? '5' : '', LotManual: false, NoLot: false, ForceLot: false, Extra: 0, ExtraAt: 0,
      Cells: [{ Id: 'v' + i, Column: 0, Text: t, OriginalText: t, Box: { X: 60, Y: 110 + 40 * i, Width: 1000, Height: 34 }, Ink: { X: 64, Y: 114 + 40 * i, Width: 300, Height: 26 }, FontSize: 24, Align: 'Left', Indent: 0, Locked: false, Strikes: [], Colors: [], Manual: false }],
    })) }] }] };
  const row = page.Tables[0].Rows[0];
  check(!canAddLot(row.Lines[1], row), 'avant : pas de « + »');
  upgradePage(page);
  eq('1 caisson en bois beige à 2 tiroirs', row.Lines[1].Cells[0].Text, 'lecture corrigée');
  check(canAddLot(row.Lines[1], row) && canAddLot(row.Lines[2], row), '« + » sur les deux caissons');
  eq('5', row.Lines[0].Lot, 'numéro gardé');
});

test('Rouvrir un projet ne change rien (rangées agrandies : les autres ne sont plus réunies)', () => {
  const p = fromPages(['page1']);
  const page = p.Pages[0];
  createEmptyLots(p); fillLotsAutomatically(p);
  const t = page.Tables.find((x) => x.HasGrid !== false && x.Rows.length > 8);
  const rows = t.Rows.length;
  let n = 0;
  for (const row of [...t.Rows]) {
    const l = row.Lines[0];
    if (!canCopyLine(page, l) || n++ % 5 >= 3) continue; // deux rangées sur cinq restent à leur hauteur, côte à côte
    l.Cells[0].Text += '\nligne 2\nligne 3\nligne 4\nligne 5\nligne 6\nligne 7';
    setExtra(page, l, extraFor(l, l.Cells[0], 7, l.Cells[0].FontSize));
  }
  resyncLots(p);
  const lots = [...objectLines(p)].length;
  for (const rev of [1, 0]) { // 0 : projet enregistré par une version précédente
    page.Rev = rev;
    const again = JSON.parse(JSON.stringify(p));
    for (const pg of again.Pages) upgradePage(pg);
    resyncLots(again);
    eq(rows, again.Pages[0].Tables.find((x) => x.HasGrid !== false && x.Rows.length > 8).Rows.length, 'rangées gardées');
    eq(lots, [...objectLines(again)].length, 'lots gardés');
    page.Rev = 1;
    if (rev === 1) eq(JSON.stringify(p), JSON.stringify(again), 'projet identique après réouverture');
  }
});

test('Réduire la rangée : l\'espace vide imprimé part, la rangée prend la hauteur des autres ; et revient', () => {
  const p = fromPages(['page1']);
  const a = p.Pages[0], t = a.Tables[0];
  const before = JSON.stringify(a);
  const dans = findLine(a, "DANS L'ENTREPOT");
  const laves = findLine(a, '2 laves main en inox + 1 sanibroyeur SPEED');
  const rolls = findLine(a, '2 rolls en métal');
  check(!rowTrimOf(a, rolls), 'rangée normale : rien à réduire');
  check(splitAt(a, laves), 'séparée');
  const r = t.Rows.findIndex((x) => x.Lines.includes(dans));
  const h0 = t.RowYs[r + 1] - t.RowYs[r], hn = t.RowYs[r + 3] - t.RowYs[r + 2];
  check(rowTrimOf(a, dans), 'espace vide au-dessus de DANS L\'ENTREPOT');
  const H = a.Height;
  check(trimRow(a, dans), 'réduite');
  const h1 = t.RowYs[r + 1] - t.RowYs[r];
  check(h1 < h0 && h1 <= hn * 1.6, `hauteur ${h0} → ${h1} (rangée normale ${hn})`);
  eq(H - (h0 - h1), a.Height, 'la page raccourcit d\'autant');
  check(!rowTrimOf(a, dans), 'plus rien à réduire');
  const img = stretch(load('page1').n.image, a);
  eq(a.Height, img.h, 'image');
  const c = dans.Cells[0];
  check(Rect.cy(c.Box) > t.RowYs[r] && Rect.cy(c.Box) < t.RowYs[r + 1] && c.Ink.Y >= cutY(t.RowYs[r]) + 5, 'case dans sa rangée');
  check(trimsOf(a, dans).length > 0 && untrimRow(a, dans), 'hauteur d\'origine');
  eq(H, a.Height, 'page revenue');
  removeAddedRow(a, laves);
  if (!a.Inserts.length) delete a.Inserts;
  eq(before.replace(/"Bounds":\{[^}]*\}/g, ''), JSON.stringify(a).replace(/"Bounds":\{[^}]*\}/g, ''), 'page d\'origine');
});

test('Couleur du texte : sur la sélection, suit la saisie, .txt inchangé', () => {
  const p = threePages();
  const l0 = lines(p);
  const f = findLine(p.Pages[0], '2 rolls en métal').Cells[0];
  setColor(f, 2, 7, 'red');
  eq('null,red,null', colorRuns(f).map((r) => String(r.color)).join(','), 'morceaux');
  const old = f.Text; f.Text = 'Lot ' + old; adjustStrikes(f, old, f.Text);
  eq('rolls', f.Text.substr(f.Colors[0].Start, f.Colors[0].Length), 'suit le texte');
  eq(l0.join('|'), lines(p).join('|').replace('Lot 2 rolls', '2 rolls'), '.txt sans couleur');
  setColor(f, f.Colors[0].Start, f.Colors[0].Start + f.Colors[0].Length, 'red');
  eq(0, f.Colors.length, 'même couleur une 2e fois : retirée');
  setColor(f, 0, 0, 'blue');
  eq(f.Text.length, f.Colors[0].Length, 'sans sélection : toute la case');
});

test('Nom de fichier abîmé réparé', () => {
  eq('BEENDHI prisé.pdf', repairName('BEENDHI prisÃ©.pdf'), 'réparation');
});

test('Bord gauche coupé et filet penché : colonne des désignations gardée, aucune rangée perdue', () => {
  const w = 1700, h = 2400, data = new Uint8ClampedArray(w * h).fill(250);
  const box = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) data[y * w + x] = 20; };
  for (const [a, b] of [[300, 900], [940, 1300], [1340, 2200]]) box(59, a, 61, b);
  for (const x of [1200, 1400, 1580]) box(x - 1, 300, x + 1, 2200);
  for (let y = 300; y <= 2200; y += 100) {
    if (y === 800) { for (let x = 60; x <= 1580; x++) { const yy = 800 + Math.trunc((x - 60) * 7 / 1521); box(x, yy, x, yy + 2); } continue; }
    box(60, y - 1, 1580, y + 1);
  }
  const grids = detectGrids(raster(w, h, 1, data));
  eq(1, grids.length, 'un tableau');
  const g = grids[0];
  eq(4, g.ColumnXs.length, 'colonne des désignations gardée');
  check(Math.abs(g.ColumnXs[0] - 60) <= 3, 'bord gauche à 60');
  eq(20, g.RowYs.length, 'tous les filets, même le penché');
  check(g.RowYs.some((y) => y > 798 && y < 810), 'filet penché trouvé');
});

function loseFirstColumn(page) {
  const t = page.Tables.find((x) => x.HasGrid !== false && x.ColumnXs.length >= 3);
  for (const row of t.Rows)
    for (const l of row.Lines) {
      for (const f of l.Cells.filter((c) => c.Column === 0)) {
        l.Cells.splice(l.Cells.indexOf(f), 1);
        if (f.Text.trim().length > 0) page.LooseLines.push({ Kind: 'Ignoree', OutsideTable: true, Cells: [f], Lot: '' });
      }
      for (const f of l.Cells) f.Column--;
    }
  t.ColumnXs.splice(0, 1);
  page.GridRev = 0;
  return t;
}

test('Réparation : colonne des désignations perdue retrouvée à l\'ouverture, page retouchée jamais relue', () => {
  const page = analyzePage('page1'), img = load('page1').n.image;
  const cols = page.Tables.find((x) => x.HasGrid !== false && x.ColumnXs.length >= 3).ColumnXs.length;
  const first = page.Tables.flatMap((t) => t.Rows).flatMap((r) => r.Lines).find((l) => l.Kind === 'Article' && l.Cells[0].Text.length > 8).Cells[0].Text;
  loseFirstColumn(page);
  check(repairPending(page) && untouched(page), 'page ancienne, jamais retouchée');
  check(regrid(page, img), 'page relue');
  eq(cols, page.Tables.find((x) => x.HasGrid !== false && x.ColumnXs.length >= 3).ColumnXs.length, 'colonne retrouvée');
  check(page.Tables.flatMap((t) => t.Rows).flatMap((r) => r.Lines).some((l) => l.Cells.some((c) => c.Column === 0 && c.Text === first)), 'désignation de nouveau dans le tableau');
  check(!repairPending(page) && !regrid(page, img), 'une seule fois');
  const touched = analyzePage('page1');
  const t2 = loseFirstColumn(touched);
  t2.Rows.flatMap((r) => r.Lines).find((l) => l.Cells.length > 0).Cells[0].Text = 'tapé à la main';
  const n2 = t2.ColumnXs.length;
  check(!regrid(touched, img), 'page retouchée : pas relue');
  eq(n2, t2.ColumnXs.length, 'rien n\'a bougé');
});

test('Page ajoutée : bord gauche effacé par endroits, la colonne des désignations est gardée', () => {
  const p = newProject();
  p.Pages.push(analyzePage('page1'));
  const model = p.Pages[0], src = load('page1').n.image;
  const img = raster(src.w, src.h, src.ch, new Uint8ClampedArray(src.data));
  const t = model.Tables.find((x) => x.HasGrid !== false && x.ColumnXs.length >= 3);
  const x0 = Math.round(t.ColumnXs[0]);
  for (let y = 0; y < img.h; y++) if (y % 3 !== 0) for (let x = Math.max(0, x0 - 4); x <= x0 + 4; x++) for (let c = 0; c < img.ch; c++) img.data[(y * img.w + x) * img.ch + c] = 250;
  const a = addBlankPage(p, model, 1, img, 'aj');
  eq(t.ColumnXs.length, a.Tables[model.Tables.indexOf(t)].ColumnXs.length, 'colonne des désignations gardée');
});

test('Repli des désignations sur la colonne la plus étroite où elles peuvent être rangées', () => {
  const p = newProject();
  for (const id of ['large', 'etroite', 'parasite']) {
    const pg = analyzePage('page1');
    pg.Id = id;
    let n = 0;
    for (const f of allFields(pg)) f.Id = `${id}-${n++}`;
    p.Pages.push(pg);
  }
  const grid = (pg) => pg.Tables.find((x) => x.HasGrid !== false && x.ColumnXs.length >= 3);
  const wide = grid(p.Pages[0]), narrow = grid(p.Pages[1]), junk = grid(p.Pages[2]);
  narrow.ColumnXs[1] -= 100;
  junk.ColumnXs[1] = junk.ColumnXs[0] + 60;
  check(!setNarrowing(p), 'sans lots : rien ne se replie');
  numberLots(p, 1);
  check(setNarrowing(p), 'lots créés : repli calculé');
  const f = wide.Rows.flatMap((r) => r.Lines).find((l) => l.Cells.some((c) => c.Column === 0 && c.Text.length > 0)).Cells.find((c) => c.Column === 0);
  eq(100, narrowOf(f), 'désignation de la page large : repliée de 100');
  eq(f.Box.Width - 100, wrapWidth(f), 'largeur de repli');
  eq(0, Math.max(...narrow.Rows.flatMap((r) => r.Lines).flatMap((l) => l.Cells).map(narrowOf)), 'page la plus étroite : rien');
  check(!setNarrowing(p), 'rien de changé au 2e appel');
});

test('Filet penché et taché recopié droit et entier pour une ligne ajoutée ; filets effacés redessinés', () => {
  const w = 600, h = 80, data = new Uint8ClampedArray(w * h).fill(250);
  for (let x = 0; x < w; x++) {
    if (x >= 300 && x < 360) continue;
    const y = 30 + Math.trunc(x * 7 / w);
    data[y * w + x] = data[(y + 1) * w + x] = 30;
  }
  const img = raster(w, h, 1, data);
  const page = newPage({ Width: w, Height: h });
  insertBand(page, 60, [{ Src: 31, Height: 5, Straight: true }, { Src: 40, Height: 10, Gap: true, Span: 5, Cols: [20, 580], X0: 10, X1: 590 }], 'Copy');
  const out = stretch(img, page);
  let dark = 0;
  for (let x = 0; x < w; x++) { let any = false; for (let y = 60; y < 65; y++) any ||= out.data[y * w + x] < 150; if (any) dark++; }
  check(dark >= w - 2, `filet recopié entier (${dark}/${w})`);
  check(out.data[70 * w + 20] < 150 && out.data[70 * w + 580] < 150, 'filets du tableau effacés redessinés');
});

test('Ligne ajoutée : mêmes filets que la page à cet endroit (bord gauche, épaisseur, sans écriture)', () => {
  const w = 400, h = 300, data = new Uint8ClampedArray(w * h).fill(250);
  const px = (x, y, v) => { data[y * w + x] = v; };
  for (const ry of [50, 100, 150, 200, 250]) for (let x = 10; x < 390; x++) { px(x, ry, 40); px(x, ry + 1, 40); }
  for (let y = 50; y < 252; y++) { px(10, y, 90); px(11, y, 90); px(60, y, 140); px(61, y, 140); px(388, y, 40); px(389, y, 40); }
  for (let y = 108; y < 128; y++) for (let x = 58; x < 67; x++) px(x, y, 20);
  for (let x = 150; x < 220; x++) px(x, 151, 20);
  const img = raster(w, h, 1, data);
  const page = newPage({ Width: w, Height: h });
  insertBand(page, 148, [{ Src: 98, Height: 5, Straight: true }, { Src: 103, Height: 40, Gap: true, Span: 40, Cols: [60, 389], X0: 55, X1: 394 }], 'Copy');
  const o = stretch(img, page), P = (x, y) => o.data[y * w + x], mid = 148 + 5 + 20;
  check(P(10, mid) < 150 && P(11, mid) < 150, 'bord gauche prolongé');
  check(P(60, mid) === 140 && P(61, mid) === 140 && P(59, mid) > 200 && P(63, mid) > 200, `filet lot/désignation : même trait (${P(59, mid)} ${P(60, mid)} ${P(61, mid)} ${P(63, mid)})`);
  check(P(388, mid) === 40 && P(30, mid) === 250, 'filet de droite, papier ailleurs');
  let dark = 0;
  for (let x = 10; x < 390; x++) { let any = false; for (let y = 148; y < 153; y++) any ||= P(x, y) < 150; if (any) dark++; }
  check(dark >= 378, `filet du haut entier (${dark})`);
  let thick = 0;
  for (let y = 148; y < 153; y++) if (P(180, y) < 150) thick++;
  check(thick === 2, `filet du haut : 2 px, sans le trait d'écriture (${thick})`);
});

test('Ligne vide jamais cachée ni perdue (bande sous le texte, lignes rangées autour)', () => {
  const p = fromPages(['page1']);
  const page = p.Pages[0];
  const row = page.Tables.flatMap((t) => t.Rows).sort((x, y) => y.Lines.length - x.Lines.length)[0];
  const a = row.Lines[0], blank = row.Lines[1];
  for (const c of blank.Cells) { c.Text = ''; c.Ink = { X: 0, Y: 0, Width: 0, Height: 0 }; }
  a.Cells[0].Text += '\nune précision\nencore une\net une autre';
  setExtra(page, a, 90);
  const bottom = Math.max(...a.Cells.map((c) => c.Box.Y + c.Box.Height));
  const mid = () => Math.min(...blank.Cells.map((c) => Rect.cy(baseBox(blank, c))));
  check(bottom <= mid() + 1, `la ligne agrandie ne recouvre pas la ligne vide (${bottom.toFixed(0)} ≤ ${mid().toFixed(0)})`);
  setExtra(page, a, 0); setExtra(page, a, 90);
  a.ExtraAt = Math.trunc(mid() + 20);
  check(reseatExtras(page), 'réparation faite');
  check(a.ExtraAt < mid(), 'bande remise au-dessus de la ligne vide');
  numberLots(p, 1);
  const objs = row.Lines.filter((l) => hasLotCellT(l));
  if (objs.length >= 2) { setLot(p, objs[0], '900'); setLot(p, objs[objs.length - 1], '1'); }
  p.SortLots = true; snapshotSort(p);
  const plan = planArrangement(p);
  const seen = new Map();
  p.Pages.forEach((pg, k) => viewOf(p, plan, k).lines.filter((e) => !e.carriedOnly).forEach((e) => seen.set(e.line, (seen.get(e.line) ?? 0) + 1)));
  const gone = new Set(plan.units.filter((u) => u.kind === 'deleted').flatMap((u) => u.lines));
  const lost = page.Tables.flatMap((t) => t.Rows.flatMap((r) => r.Lines)).filter((l) => !l.Deleted && !gone.has(l) && l.Cells.length && seen.get(l) !== 1);
  eq(0, lost.length, 'aucune ligne disparue de l\'écran');
});

test('« Séparer ici » dans un écart agrandi : filet à sa rangée ; ancien projet affiché à sa place', () => {
  const page = fromPages(['page1']).Pages[0];
  const row = page.Tables.flatMap((t) => t.Rows).filter((r) => r.Lines.filter((l) => l.Cells.length).length >= 2).sort((x, y) => y.Lines.length - x.Lines.length)[0];
  const b = row.Lines[1];
  const gap = rowGaps(page, b).find((g) => g.kind === 'mid');
  check(setGap(page, gap.line, gap.key, gap.h + 30), 'écart agrandi');
  const space = page.Inserts.find((x) => x.Kind === 'Space');
  check(splitAt(page, b), 'séparé');
  const split = page.Inserts.find((x) => x.Kind === 'Split');
  check(!(split.At > space.At && split.At < space.At + space.Height), `filet hors de l'écart (${split.At} / ${space.At}+${space.Height})`);
  const t = page.Tables.find((x) => x.Rows.some((r) => r.Inserted === split.Id));
  const r1 = t.Rows.findIndex((r) => r.Inserted === split.Id);
  eq(split.At, cutY(t.RowYs[r1]), 'rangée au filet');
  eq(split.Parts[0].Src + 1, toBase(page, split.At + 1), 'filet affiché à sa rangée');
  const old = { Id: 'old', Kind: 'Split', At: space.At + Math.trunc(space.Height / 2), Height: 5, Parts: [{ Src: split.Parts[0].Src, Height: 5 }] };
  shiftBelow(page, old.At, 5);
  page.Inserts.push(old);
  eq(old.Parts[0].Src + 1, toBase(page, old.At + 1), 'filet d\'un ancien projet affiché à sa place');
  check(toBase(page, old.At - 1) === null && toBase(page, old.At + 5) === null, 'écart de part et d\'autre');
});

test('Numéro de lot trop long : Synchroniser ne plante plus', () => {
  const p = fromPages(['page1']);
  numberLots(p, 1);
  const objs = [...objectLines(p)];
  objs[1].line.Lot = '17252252252';
  objs[2].line.Lot = '';
  fillLotsAutomatically(p);
  check(objs[2].line.Lot.length > 0, 'case vide remplie');
});

test('15 lignes ajoutées puis supprimées d\'un coup : la page revient à sa taille et à ses rangées', () => {
  const p = fromPages(['page1']);
  const page = p.Pages[0], img = load('page1').n.image;
  const h0 = page.Height, rows0 = page.Tables.reduce((s, t) => s + t.Rows.length, 0);
  const line = page.Tables.flatMap((t) => t.Rows).flatMap((r) => r.Lines).find((l) => l.Kind === 'Article' && l.Cells[0].Text.length > 5);
  eq(15, addRows(p, page, line, 15, { img }).added, '15 lignes ajoutées');
  const added = page.Tables.flatMap((t) => t.Rows).filter((r) => r.Inserted != null).flatMap((r) => r.Lines);
  for (const l of added.reverse()) check(removeAddedRow(page, l), 'ligne ajoutée retirée');
  forgetTrims(page);
  eq(h0, page.Height, 'taille d\'origine');
  eq(rows0, page.Tables.reduce((s, t) => s + t.Rows.length, 0), 'rangées d\'origine');
});

test('Un numéro de lot tapé ne déplace rien : seul « Synchroniser » range les lignes', () => {
  const p = fromPages(['page1']);
  numberLots(p, 1);
  p.SortLots = true;
  snapshotSort(p);
  eq(0, planArrangement(p).moving.filter((u) => u.kind === 'sort').length, 'dans l\'ordre : rien ne bouge');
  const first = [...objectLines(p)][0].line;
  setLot(p, first, '999');
  eq(0, planArrangement(p).moving.filter((u) => u.kind === 'sort').length, 'numéro tapé : la ligne reste à sa place');
  snapshotSort(p);
  check(planArrangement(p).moving.some((u) => u.kind === 'sort' && u.lines.includes(first)), 'Synchroniser : la ligne rejoint sa place');
});

test('Hors ligne : tous les fichiers de l\'app sont mis en cache', () => {
  const sw = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'sw.js'), 'utf8');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const missing = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (rel !== 'tests') walk(rel); continue; }
      if (['package.json', 'sw.js'].includes(rel) || e.name.includes('LICENSE')) continue;
      if (!sw.includes(`'${rel}'`)) missing.push(rel);
    }
  };
  walk('');
  eq('', missing.join(', '), 'fichiers absents du cache');
});

const windowsTxt = process.argv[2];
if (windowsTxt) {
  test('Export .txt identique à la version Windows (octet pour octet)', () => {
    const win = readFileSync(windowsTxt, 'utf8').replace(/^﻿/, '');
    const js = buildTxt(threePages()).text;
    if (win !== js) {
      const a = win.split('\r\n'), b = js.split('\r\n');
      const k = a.findIndex((l, i) => l !== b[i]);
      throw new Error(`différence ligne ${k + 1} : Windows « ${a[k]} » / iPad « ${b[k]} »`);
    }
  });
}

const windowsFrame = process.argv[4];
if (windowsFrame) {
  test('Colonne des lots identique à Windows (pixel pour pixel)', () => {
    const p = threePages();
    numberLots(p, 1);
    const page = p.Pages[2];
    const carton = page.Tables.flatMap((t) => t.Rows).flatMap((r) => r.Lines).find((l) => l.Cells[0].Text === 'CARTONNAGE');
    setExtra(page, carton, 37);
    const js = drawLotColumns(stretch(load(page.Id).n.image, page), page);
    const win = readPgm(windowsFrame);
    eq(`${win.w}x${win.h}`, `${js.w}x${js.h}`, 'taille');
    const k = win.data.findIndex((v, i) => v !== js.data[i]);
    eq(-1, k, `premier pixel différent (${k % win.w}, ${Math.trunc(k / win.w)})`);
  });
}

const windowsArrange = process.argv[5];
if (windowsArrange) {
  test('Lots 0 en fin, rangée déplacée, totaux : identique à Windows (texte, pixels)', () => {
    const p = arrangeScenario();
    const plan = planArrangement(p);
    recomputeTotals(p, plan);
    const win = readFileSync(join(windowsArrange, 'export.txt'), 'utf8').replace(/^\uFEFF/, '');
    const js = buildTxt(p).text;
    if (win !== js) {
      const a = win.split('\r\n'), b = js.split('\r\n');
      const k = a.findIndex((l, i) => l !== b[i]);
      throw new Error(`.txt ligne ${k + 1} : Windows « ${a[k]} » / iPad « ${b[k]} »`);
    }
    const { out } = composeAll(p, (pg) => drawLotColumns(load(pg.Id).n.image, pg));
    p.Pages.forEach((page, k) => {
      const w = readPgm(join(windowsArrange, page.Id + '.pgm'));
      eq(`${w.w}x${w.h}`, `${out[k].w}x${out[k].h}`, `taille ${page.Id}`);
      const i = w.data.findIndex((v, j) => v !== out[k].data[j]);
      eq(-1, i, `${page.Id} : premier pixel différent (${i % w.w}, ${Math.trunc(i / w.w)})`);
    });
  });
}

const windowsRows = process.argv[6];
if (windowsRows) {
  test('Lignes ajoutées : identique à Windows (texte, pixels)', () => {
    const p = rowsScenario();
    const win = readFileSync(join(windowsRows, 'export.txt'), 'utf8').replace(/^\uFEFF/, '');
    const js = buildTxt(p).text;
    if (win !== js) {
      const a = win.split('\r\n'), b = js.split('\r\n');
      const k = a.findIndex((l, i) => l !== b[i]);
      throw new Error(`.txt ligne ${k + 1} : Windows « ${a[k]} » / iPad « ${b[k]} »`);
    }
    for (const page of p.Pages) {
      const js2 = drawLotColumns(stretch(load(page.Id).n.image, page), page);
      const w = readPgm(join(windowsRows, page.Id + '.pgm'));
      eq(`${w.w}x${w.h}`, `${js2.w}x${js2.h}`, `taille ${page.Id}`);
      const i = w.data.findIndex((v, j) => v !== js2.data[j]);
      eq(-1, i, `${page.Id} : premier pixel différent (${i % w.w}, ${Math.trunc(i / w.w)})`);
    }
  });
}

function endScenario() {
  const p = fromPages(['page1', 'page5']);
  createEmptyLots(p);
  fillLotsAutomatically(p);
  p.EndLots = { Mode: 'page', AfterId: 'page1' };
  setLot(p, findLine(p.Pages[0], '2 rolls en métal'), '0');
  setLot(p, findLine(p.Pages[0], '1 gazelle TULESCA inox'), '0');
  setLot(p, findLine(p.Pages[1], 'CARTONNAGE'), '0');
  findLine(p.Pages[0], '1 compresseur à vis ATLASCAPCO avec cuve 250L + 1 sécheur ATLASCAPCO').Deleted = true;
  addTotalLine(p.Pages[1], findLine(p.Pages[1], 'PRODUITS FINIS'), { Mode: 'above' });
  syncEndPages(p);
  return p;
}
function composeEnd(p) {
  const plan = planArrangement(p);
  recomputeTotals(p, plan);
  const imgs = p.Pages.map((pg) => (pg.EndLots ? null : drawLotColumns(stretch(load(pg.Id).n.image, pg), pg)));
  return { plan, out: p.Pages.map((pg, k) => composePage(p, plan, k, imgs[plan.pages[k].template ?? k],
    new Map(plan.pages[k].pieces.filter((x) => x.kind === 'unit').map((x) => [x.unit, unitCrop(x.unit, imgs[x.unit.p])])))) };
}

test('Scénario lots de fin + ligne supprimée + TOTAL : cohérent', () => {
  const p = endScenario();
  eq('page1,END,page5', p.Pages.map((x) => (x.EndLots ? 'END' : x.Id)).join(','), 'pages');
  const { plan, out } = composeEnd(p);
  eq(3, plan.moving.length, 'trois lots 0 sur la page de fin');
  eq(p.Pages[0].Height, out[1].h, 'page de fin à la hauteur du modèle');
});

const windowsFin = process.argv[7];
if (windowsFin) {
  test('Lots de fin, ligne supprimée, ligne TOTAL : identique à Windows (texte, pixels)', () => {
    const p = endScenario();
    const { out } = composeEnd(p);
    const win = readFileSync(join(windowsFin, 'export.txt'), 'utf8').replace(/^\uFEFF/, '');
    const js = buildTxt(p).text;
    if (win !== js) {
      const a = win.split('\r\n'), b = js.split('\r\n');
      const k = a.findIndex((l, i) => l !== b[i]);
      throw new Error(`.txt ligne ${k + 1} : Windows « ${a[k]} » / iPad « ${b[k]} »`);
    }
    out.forEach((img, k) => {
      const w = readPgm(join(windowsFin, `${k}.pgm`));
      eq(`${w.w}x${w.h}`, `${img.w}x${img.h}`, `taille page ${k + 1}`);
      const i = w.data.findIndex((v, j) => v !== img.data[j]);
      eq(-1, i, `page ${k + 1} : premier pixel différent (${i % w.w}, ${Math.trunc(i / w.w)})`);
    });
  });
}

test('Export PDF : une page par image, JPEG gardé tel quel, largeur A4', () => {
  const jpegs = ['page1', 'page2', 'page5'].map((n) => new Uint8Array(readFileSync(join(FIX, n + '.jpg'))));
  const pdf = buildPdf(jpegs, 'BEENDHI prisé – modifié');
  const text = new TextDecoder('latin1').decode(pdf);
  eq(3, (text.match(/\/Type \/Page /g) ?? []).length, 'trois pages');
  check(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'), 'en-tête et fin');
  const { w, h } = jpegInfo(jpegs[0]);
  check(text.includes(`/MediaBox [0 0 595 ${Math.round((595 * h / w) * 100) / 100}]`), 'largeur A4, hauteur au prorata');
  const at = text.indexOf('stream\n', text.indexOf('/Subtype /Image')) + 7;
  eq(jpegs[0].length, pdf.subarray(at, at + jpegs[0].length).findIndex((v, i) => v !== jpegs[0][i]) < 0 ? jpegs[0].length : -1, 'JPEG intact dans le PDF');
});

/** Texte des trois pages de test (même scénario que la commande export-pdf de Windows). */
function pdfTexts() {
  const p = fromPages(['page1', 'page2', 'page5']);
  numberLots(p, 1);
  p.Pages[0].Tables[0].Rows[1].Lines[0].Cells[0].Text = '1 écran « œuvre » — 12 € (copie) ✓';
  const plan = planArrangement(p);
  return [0, 1, 2].map((k) => textItems(p, plan, k, (l, c) => [{ Text: c.Text, X: c.Box.X + c.Indent, Y: c.Box.Y, W: c.Box.Width, H: c.Box.Height }]));
}

test('Export PDF : texte invisible sélectionnable (caractères français, ordre de lecture, lots)', () => {
  const jpegs = ['page1', 'page2', 'page5'].map((n) => new Uint8Array(readFileSync(join(FIX, n + '.jpg'))));
  const texts = pdfTexts();
  const pdf = new TextDecoder('latin1').decode(buildPdf(jpegs, 'x', texts));
  check(pdf.includes('BT 3 Tr') && pdf.includes('/BaseFont /Helvetica /Encoding /WinAnsiEncoding'), 'texte invisible, police standard');
  check(pdf.includes('(1 \\351cran \\253 \\234uvre \\273 \\227 12 \\200 \\(copie\\) ?) Tj'), 'é « œ » — € et parenthèses codés, ✓ remplacé');
  const t0 = texts[0];
  check(t0.length > 10 && t0.some((t) => t.Text === '1'), `texte de la page et numéros de lot (${t0.length})`);
  for (let i = 1; i < t0.length; i++) check(t0[i].Y + t0[i].H / 2 >= t0[i - 1].Y + t0[i - 1].H / 2 - Math.max(t0[i].H, t0[i - 1].H), `ordre de lecture (${t0[i - 1].Text} / ${t0[i].Text})`);
});

const windowsPdf = process.argv[8];
if (windowsPdf) {
  test('Export PDF identique à Windows (octet pour octet)', () => {
    const jpegs = ['page1', 'page2', 'page5'].map((n) => new Uint8Array(readFileSync(join(FIX, n + '.jpg'))));
    const js = buildPdf(jpegs, 'BEENDHI prisé – modifié', pdfTexts()), win = new Uint8Array(readFileSync(windowsPdf));
    eq(win.length, js.length, 'taille');
    eq(-1, win.findIndex((v, i) => v !== js[i]), 'premier octet différent');
  });
}

const windowsLots = process.argv[3];
if (windowsLots) {
  test('Export .txt avec lots identique à Windows', () => {
    const win = readFileSync(windowsLots, 'utf8').replace(/^\uFEFF/, '');
    const p = threePages();
    numberLots(p, 1);
    const js = buildTxt(p).text;
    if (win !== js) {
      const a = win.split('\r\n'), b = js.split('\r\n');
      const k = a.findIndex((l, i) => l !== b[i]);
      throw new Error(`ligne ${k + 1} : Windows « ${a[k]} » / iPad « ${b[k]} »`);
    }
  });
}

console.log(failed === 0 ? `${count} tests, tous réussis.` : `${failed} échec(s) sur ${count}.`);
process.exit(failed === 0 ? 0 : 1);
