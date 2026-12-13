using RetoucheInventaire.Core.Imaging;
using RetoucheInventaire.Core.Model;

namespace RetoucheInventaire.Core.Analysis;

/// <summary>
/// Toute écriture d'une rangée est une ligne. La lecture du texte (OCR) rate des lignes : texte barré au stylo, mots
/// manuscrits, numéro entouré… Ces écritures n'appartenaient à aucune ligne : on ne pouvait ni cliquer dessus, ni les
/// remplacer, et elles restaient sous le texte retapé de la ligne d'au-dessus. Ici, chaque paquet d'encre d'une rangée qui
/// n'est sur aucune ligne devient une ligne à part (cases vides, l'encre dans la case) : on clique dessus, on tape, l'ancienne
/// écriture disparaît. Même règle que la version iPhone/iPad (inklines.js).
/// </summary>
public static class InkLines
{
    /// <summary>Version de cette recherche (<see cref="Page.InkRev"/>) : 1 = première.</summary>
    public const int CurrentRev = 1;

    /// <summary>Gris en dessous duquel un point est de l'encre (noir, bleu, rouge du stylo).</summary>
    public const int Dark = 150;

    /// <summary>
    /// Ajoute une ligne pour chaque paquet d'encre des rangées des tableaux à filets qui n'est sur aucune ligne.
    /// <paramref name="image"/> : la page telle que lue (hauteur d'origine) ; les rangées décalées par une bande ajoutée sont
    /// lues à leur place d'origine, celles qui chevauchent une bande sont laissées. Renvoie le nombre de lignes ajoutées.
    /// </summary>
    public static int Complete(Page page, Raster image)
    {
        var gray = image.ToGray();
        var pieces = page.Inserts.Count > 0 || page.AllLines().Any(l => l.Extra > 0) ? PageLayout.Pieces(page) : null;
        var ids = page.AllFields().Select(f => f.Id).ToHashSet();
        int added = 0, n = 0;
        foreach (var t in page.Tables)
        {
            if (!t.HasGrid || t.ColumnXs.Count < 2 || t.RowYs.Count < 2) continue;
            int nCols = t.ColumnXs.Count - 1;
            for (int r = 0; r < t.Rows.Count && r + 1 < t.RowYs.Count; r++)
            {
                var row = t.Rows[r];
                if (row.Inserted != null || row.Lines.Any(l => l.Copy || l.Deleted)) continue;
                int top = (int)Math.Ceiling(t.RowYs[r]) + 4, bottom = (int)Math.Floor(t.RowYs[r + 1]) - 4;
                if (bottom - top < 8) continue;
                int shift = 0;
                if (pieces != null)
                {
                    var p = Base(pieces, top, bottom);
                    if (p is null) continue;
                    shift = p.Value - top;
                }
                if (top + shift < 0 || bottom + shift > gray.Height) continue;
                var clusters = Clusters(gray, t.ColumnXs, top + shift, bottom + shift, nCols)
                    .Select(c => (Top: c.Top - shift, Bottom: c.Bottom - shift, c.Inks)).ToList();
                foreach (var c in clusters)
                {
                    if (Covered(row, c.Top, c.Bottom)) continue;
                    // Bout de lecture (quelques lettres) au milieu de l'écriture : sa ligne prend toute l'écriture.
                    var part = row.Lines.FirstOrDefault(l => l.Cells.All(f => !f.IsModified) && Inside(Span(l), c.Top, c.Bottom));
                    if (part != null)
                    {
                        Grow(part, c.Top, c.Bottom, c.Inks.Select(k => k.IsEmpty ? k : k with { Y = k.Y - shift }).ToList());
                        added++;
                        continue;
                    }
                    // Entre l'encre des lignes voisines : jamais par-dessus (chaque ligne efface ce qui est à elle).
                    int at0 = row.Lines.FindIndex(l => Span(l).Top > c.Top);
                    var prev = at0 < 0 ? row.Lines.LastOrDefault() : at0 > 0 ? row.Lines[at0 - 1] : null;
                    var next = at0 < 0 ? null : row.Lines[at0];
                    double lo = prev is null ? double.MinValue : Span(prev).Bottom, hi = next is null ? double.MaxValue : Span(next).Top;
                    var line = NewLine(t, row, c.Top, c.Bottom, c.Inks.Select(k => k.IsEmpty ? k : k with { Y = k.Y - shift }).ToList(), nCols, lo, hi);
                    if (line is null) continue;
                    foreach (var f in line.Cells)
                    {
                        string id;
                        do id = $"{page.Id}-e{n++}"; while (ids.Contains(id));
                        ids.Add(id);
                        f.Id = id;
                    }
                    if (at0 < 0) row.Lines.Add(line); else row.Lines.Insert(at0, line);
                    Trim(row, line);
                    added++;
                }
            }
        }
        return added;
    }

    /// <summary>
    /// Écriture sous un clic, dans l'image affichée : le paquet d'encre de la rangée [top, bottom[ qui contient y (à 6 px
    /// près), avec l'encre de chaque colonne ; aucun si rien n'est écrit là.
    /// </summary>
    public static (int Top, int Bottom, List<RectD> Inks)? ClusterAt(Raster image, IReadOnlyList<double> columnXs, int top, int bottom, int y)
    {
        if (columnXs.Count < 2) return null;
        top = Math.Max(0, top + 3); bottom = Math.Min(image.Height, bottom - 3);
        if (bottom - top < 8) return null;
        var list = Clusters(image.ToGray(), columnXs, top, bottom, columnXs.Count - 1);
        foreach (var c in list.OrderBy(c => y < c.Top ? c.Top - y : y >= c.Bottom ? y - c.Bottom + 1 : 0))
            if (y >= c.Top - 6 && y < c.Bottom + 6) return c;
        return null;
    }

    /// <summary>
    /// Écriture cliquée qui n'est sur aucune ligne : une ligne à cet endroit de la rangée r ([top, bottom[ et l'encre de
    /// chaque colonne, en coordonnées de la page). Renvoie la ligne, ou rien si elle tomberait sur une ligne existante.
    /// </summary>
    public static PrintedLine? AddAt(Page page, Table t, int r, double top, double bottom, List<RectD> inks)
    {
        if (r < 0 || r >= t.Rows.Count || r + 1 >= t.RowYs.Count || t.ColumnXs.Count < 2) return null;
        var row = t.Rows[r];
        int at0 = row.Lines.FindIndex(l => Span(l).Top > top);
        var prev = at0 < 0 ? row.Lines.LastOrDefault() : at0 > 0 ? row.Lines[at0 - 1] : null;
        var next = at0 < 0 ? null : row.Lines[at0];
        double lo = prev is null ? double.MinValue : Span(prev).Bottom, hi = next is null ? double.MaxValue : Span(next).Top;
        int nCols = t.ColumnXs.Count - 1;
        while (inks.Count < nCols) inks.Add(RectD.Empty);
        var line = NewLine(t, row, (int)Math.Floor(top), (int)Math.Ceiling(bottom), inks, nCols, lo, hi);
        if (line is null) return null;
        var ids = page.AllFields().Select(f => f.Id).ToHashSet();
        int n = 0;
        foreach (var f in line.Cells)
        {
            string id;
            do id = $"{page.Id}-c{n++}"; while (ids.Contains(id));
            ids.Add(id);
            f.Id = id;
        }
        if (at0 < 0) row.Lines.Add(line); else row.Lines.Insert(at0, line);
        Trim(row, line);
        return line;
    }

    /// <summary>
    /// Écriture cliquée hors des tableaux (titre, note, en-tête…) qui n'est sur aucune ligne : une ligne libre qui la couvre
    /// (page en coordonnées de la page), modifiable comme les autres.
    /// </summary>
    public static PrintedLine AddLoose(Page page, RectD ink)
    {
        var ids = page.AllFields().Select(f => f.Id).ToHashSet();
        int n = 0;
        string id;
        do id = $"{page.Id}-l{n++}"; while (ids.Contains(id));
        double pad = Math.Max(2, 0.2 * ink.Height);
        var line = new PrintedLine { Kind = LineKind.Ignoree, OutsideTable = true };
        line.Cells.Add(new Field
        {
            Id = id,
            Column = 0,
            Ink = ink,
            Box = RectD.FromEdges(ink.Left - 2, ink.Top - pad, ink.Right + 2, ink.Bottom + pad),
            FontSize = Math.Max(6, ink.Height / 1.05),
        });
        page.LooseLines.Add(line);
        return line;
    }

    /// <summary>Ordonnée d'origine du haut de [top, bottom[ si toute la plage est d'un seul morceau de l'image d'origine.</summary>
    private static int? Base(List<PageLayout.Piece> pieces, int top, int bottom)
    {
        int pos = 0;
        foreach (var x in pieces)
        {
            if (top < pos + x.N)
            {
                if (x.Extra || x.Gap || x.X1 > x.X0 || bottom > pos + x.N) return null;
                return x.Y0 + (top - pos);
            }
            pos += x.N;
        }
        return null;
    }

    /// <summary>
    /// Paquets d'encre de la rangée (lignes d'écriture), toutes colonnes ensemble : pour chacun, le haut, le bas et l'encre de
    /// chaque colonne (vide si rien). Les filets (traits sur presque toute la largeur d'une colonne) et les bords sont ignorés.
    /// </summary>
    private static List<(int Top, int Bottom, List<RectD> Inks)> Clusters(Raster g, IReadOnlyList<double> columnXs, int top, int bottom, int nCols)
    {
        int h = bottom - top;
        var count = new int[h];
        var perCol = new int[nCols, h];
        var minX = new int[nCols, h];
        var maxX = new int[nCols, h];
        for (int c = 0; c < nCols; c++)
        {
            int x0 = Math.Max(0, (int)Math.Ceiling(columnXs[c]) + 5), x1 = Math.Min(g.Width, (int)Math.Floor(columnXs[c + 1]) - 5);
            if (x1 - x0 < 6) { for (int y = 0; y < h; y++) minX[c, y] = int.MaxValue; continue; }
            for (int y = 0; y < h; y++)
            {
                int k = 0, lo = int.MaxValue, hi = -1, row = (top + y) * g.Width;
                for (int x = x0; x < x1; x++)
                    if (g.Data[row + x] < Dark) { k++; if (x < lo) lo = x; hi = x; }
                if (k > 0.6 * (x1 - x0)) k = 0; // filet
                perCol[c, y] = k;
                minX[c, y] = k > 0 ? lo : int.MaxValue;
                maxX[c, y] = k > 0 ? hi : -1;
                count[y] += k;
            }
        }
        var list = new List<(int, int, List<RectD>)>();
        int s = -1, last = -1;
        void Close()
        {
            if (s < 0) return;
            int a = s, b = last + 1;
            s = -1;
            if (b - a < 7) return;
            int ink = 0;
            var inks = new List<RectD>();
            for (int c = 0; c < nCols; c++)
            {
                int k = 0, lo = int.MaxValue, hi = -1, yt = -1, yb = -1;
                for (int y = a; y < b; y++)
                {
                    if (perCol[c, y] == 0) continue;
                    k += perCol[c, y];
                    lo = Math.Min(lo, minX[c, y]); hi = Math.Max(hi, maxX[c, y]);
                    if (yt < 0) yt = y;
                    yb = y;
                }
                ink += k;
                inks.Add(k >= 12 && hi - lo >= 4 ? RectD.FromEdges(lo, top + yt, hi + 1, top + yb + 1) : RectD.Empty);
            }
            if (ink < 30 || inks.All(x => x.IsEmpty)) return;
            list.Add((top + a, top + b, inks));
        }
        for (int y = 0; y < h; y++)
        {
            if (count[y] >= 2)
            {
                // Blanc entre deux lignes d'écriture : plus de 5 px, ou 3 px dès que la ligne en cours fait 12 px.
                if (s >= 0 && (y - last > 5 || (y - last > 3 && last + 1 - s >= 12))) Close();
                if (s < 0) s = y;
                last = y;
            }
        }
        Close();
        return list;
    }

    /// <summary>La ligne lue est (aux 3/5 au moins) dans le paquet d'encre.</summary>
    private static bool Inside(RectD s, int top, int bottom) =>
        !s.IsEmpty && Math.Min(bottom, s.Bottom) - Math.Max(top, s.Top) >= 0.6 * s.Height;

    private static void Grow(PrintedLine l, int top, int bottom, List<RectD> inks)
    {
        foreach (var f in l.Cells)
        {
            f.Box = RectD.FromEdges(f.Box.Left, Math.Min(f.Box.Top, top - 2), f.Box.Right, Math.Max(f.Box.Bottom, bottom + 2));
            if (f.Column < inks.Count && !inks[f.Column].IsEmpty) f.Ink = f.Ink.Union(inks[f.Column]);
        }
    }

    /// <summary>Hauteur occupée par une ligne : son encre lue, sinon ses cases.</summary>
    private static RectD Span(PrintedLine l)
    {
        var ink = l.Cells.Where(f => !f.Ink.IsEmpty).Aggregate(RectD.Empty, (a, f) => a.Union(f.Ink));
        return !ink.IsEmpty ? ink : l.Cells.Aggregate(RectD.Empty, (a, f) => a.Union(f.Box));
    }

    /// <summary>
    /// Le paquet est (au moins pour 40 % de sa hauteur) sur les lignes existantes, ensemble (lignes serrées lues comme un
    /// seul paquet d'encre), ou sur une case tapée.
    /// </summary>
    private static bool Covered(Row row, int top, int bottom)
    {
        var spans = new List<(double A, double B)>();
        foreach (var l in row.Lines)
        {
            if (l.Cells.Any(f => f.IsModified && Math.Min(bottom, f.Box.Bottom) - Math.Max(top, f.Box.Top) >= 0.4 * (bottom - top))) return true;
            var s = Span(l);
            if (s.IsEmpty) continue;
            double a = Math.Max(top, s.Top), b = Math.Min(bottom, s.Bottom);
            if (b > a) spans.Add((a, b));
        }
        double covered = 0, end = double.MinValue;
        foreach (var (a, b) in spans.OrderBy(x => x.A))
        {
            double s0 = Math.Max(a, end);
            if (b > s0) covered += b - s0;
            end = Math.Max(end, b);
        }
        return covered >= 0.4 * (bottom - top);
    }

    private static PrintedLine? NewLine(Table t, Row row, int top, int bottom, List<RectD> inks, int nCols, double lo, double hi)
    {
        // Taille du texte : celle des lignes du tableau (médiane), pas la hauteur de l'écriture (souvent plus petite).
        var sizes = t.Rows.SelectMany(x => x.Lines).SelectMany(l => l.Cells).Where(f => f.FontSize > 0).Select(f => f.FontSize).OrderBy(v => v).ToList();
        double em = sizes.Count > 0 ? sizes[sizes.Count / 2] : 0;
        double h = bottom - top;
        double y0 = top - Math.Max(2, 0.2 * h), y1 = bottom + Math.Max(2, 0.2 * h);
        int r = t.Rows.IndexOf(row);
        y0 = Math.Max(y0, t.RowYs[r] + 2);
        y1 = Math.Min(y1, t.RowYs[r + 1] - 2);
        y0 = Math.Max(y0, Math.Min(top, lo + 1));
        y1 = Math.Min(y1, Math.Max(bottom, hi - 1));
        if (y1 - y0 < 6) return null;
        var line = new PrintedLine { Kind = LineKind.Article };
        for (int c = 0; c < nCols; c++)
            line.Cells.Add(new Field
            {
                Column = c,
                Ink = inks[c],
                Box = RectD.FromEdges(t.ColumnXs[c] + 2, y0, t.ColumnXs[c + 1] - 2, Math.Max(y0 + 1, y1)),
                FontSize = em > 0 ? em : Math.Max(6, h / 1.05),
            });
        return line;
    }

    /// <summary>Les cases des lignes voisines ne mordent plus sur la nouvelle ligne (chacune efface ce qui est à elle).</summary>
    private static void Trim(Row row, PrintedLine line)
    {
        var box = line.Cells[0].Box;
        int i = row.Lines.IndexOf(line);
        if (i > 0)
            foreach (var f in row.Lines[i - 1].Cells)
                if (f.Box.Bottom > box.Top)
                    f.Box = RectD.FromEdges(f.Box.Left, f.Box.Top, f.Box.Right, Math.Max(f.Box.Top + 1, Math.Max(box.Top, f.Ink.IsEmpty ? 0 : f.Ink.Bottom)));
        if (i + 1 < row.Lines.Count)
            foreach (var f in row.Lines[i + 1].Cells)
                if (f.Box.Top < box.Bottom)
                    f.Box = RectD.FromEdges(f.Box.Left, Math.Min(f.Box.Bottom - 1, Math.Min(box.Bottom, f.Ink.IsEmpty ? double.MaxValue : f.Ink.Top)), f.Box.Right, f.Box.Bottom);
    }
}
