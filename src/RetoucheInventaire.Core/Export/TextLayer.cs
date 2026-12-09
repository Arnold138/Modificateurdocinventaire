using RetoucheInventaire.Core.Model;

namespace RetoucheInventaire.Core.Export;

/// <summary>Texte d'une page exportée, en pixels de l'image : un morceau par ligne écrite dans une case.</summary>
public sealed record TextItem(string Text, double X, double Y, double W, double H);

/// <summary>
/// Calque de texte des PDF exportés : le texte de chaque case (imprimé, corrigé ou tapé) et les numéros de lot, placés
/// là où ils sont sur l'image, pour que le texte se sélectionne, se copie et se recherche dans un lecteur PDF.
/// Portage identique dans web/core/textlayer.js.
/// </summary>
public static class TextLayer
{
    /// <summary>
    /// Morceaux de texte de la page k telle qu'exportée (page redressée, rangées à leur place à l'écran).
    /// <paramref name="typed"/> place le texte d'une case modifiée comme au dessin (lignes, en coordonnées de sa page).
    /// </summary>
    public static List<TextItem> Items(InventoryProject project, Arrangement.Plan plan, int k, Func<PrintedLine, Field, IEnumerable<TextItem>> typed)
    {
        var view = Arrangement.ViewOf(project, plan, k);
        var items = new List<TextItem>();
        void Add(PrintedLine line, Field f, double dx, double dy)
        {
            if (f.Text.Trim().Length == 0) return;
            // Texte imprimé non retouché : exactement là où est l'encre.
            if (!f.IsModified && !f.Ink.IsEmpty) { items.Add(new TextItem(f.Text.Trim(), f.Ink.X + dx, f.Ink.Y + dy, f.Ink.Width, f.Ink.Height)); return; }
            foreach (var t in typed(line, f))
                if (t.Text.Trim().Length > 0) items.Add(t with { Text = t.Text.Trim(), X = t.X + dx, Y = t.Y + dy });
        }
        foreach (var vl in view.Lines)
        {
            if (vl.Line.Deleted) continue;
            foreach (var c in vl.Cells) Add(vl.Line, c.Field, c.Dx, c.Dy);
            if (vl.LotBox is RectD b && vl.Line.Lot.Trim().Length > 0)
            {
                string lot = vl.Line.Lot.Trim();
                double w = Math.Min(b.Width, lot.Length * 0.5 * b.Height);
                items.Add(new TextItem(lot, b.X + (b.Width - w) / 2, b.Y, w, b.Height));
            }
        }
        var page = project.Pages[k];
        if (!page.EndLots)
            foreach (var line in page.LooseLines)
            {
                if (line.Deleted || line.Cells.Count == 0) continue;
                int anchor = (int)Math.Floor(PageLayout.BaseBox(line, line.Cells[0]).CenterY);
                int? my = Arrangement.MapY(plan.Pages[k], anchor);
                if (my is null) continue;
                foreach (var f in line.Cells) Add(line, f, 0, my.Value - anchor);
            }
        return Ordered(items);
    }

    /// <summary>Ordre de lecture : de haut en bas, et de gauche à droite sur une même ligne.</summary>
    public static List<TextItem> Ordered(List<TextItem> items)
    {
        var byY = items.OrderBy(t => t.Y + t.H / 2).ThenBy(t => t.X).ToList();
        var output = new List<TextItem>();
        for (int i = 0; i < byY.Count;)
        {
            double c = byY[i].Y + byY[i].H / 2, tol = byY[i].H / 2;
            int j = i + 1;
            while (j < byY.Count && byY[j].Y + byY[j].H / 2 - c < Math.Min(tol, byY[j].H / 2)) j++;
            output.AddRange(byY.Skip(i).Take(j - i).OrderBy(t => t.X));
            i = j;
        }
        return output;
    }

    /// <summary>Les morceaux placés sur la photo d'origine (page qui garde sa forme) : boîte englobante des coins.</summary>
    public static List<TextItem> OnSource(List<TextItem> items, Page page, int sourceWidth, int sourceHeight)
    {
        var forward = ImageExporter.PageToSource(page, sourceWidth, sourceHeight);
        return items.Select(t =>
        {
            var c = new[] { forward(t.X, t.Y), forward(t.X + t.W, t.Y), forward(t.X + t.W, t.Y + t.H), forward(t.X, t.Y + t.H) };
            double x0 = c.Min(p => p.X), x1 = c.Max(p => p.X), y0 = c.Min(p => p.Y), y1 = c.Max(p => p.Y);
            return t with { X = x0, Y = y0, W = x1 - x0, H = y1 - y0 };
        }).ToList();
    }
}
