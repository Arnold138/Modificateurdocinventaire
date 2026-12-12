// « Journée de travail » d'un client, sur la vraie application Windows (CI), à la souris et au clavier :
//   ajouter 50 lignes, cliquer dans CHAQUE ligne ajoutée et y écrire (courte / longue en alternant), un pavé de texte dans
//   un lot imprimé, en supprimer 30, puis la carte des clics : chaque point du tableau où un clic ne donne aucune case.
// Captures à chaque étape (dossier des captures). Les refus de clic sont des échecs.
using System.Diagnostics;
using System.Drawing;
using FlaUI.Core;
using FlaUI.Core.AutomationElements;
using FlaUI.Core.Capturing;
using FlaUI.Core.Definitions;
using FlaUI.Core.Input;
using FlaUI.Core.WindowsAPI;
using FlaUI.UIA3;
using Application = FlaUI.Core.Application;

static class Journee
{
    public static int Run(string exe, string file, string outDir)
    {
        Directory.CreateDirectory(outDir);
        int failures = 0, shot = 0;
        var clock = Stopwatch.StartNew();
        var journal = Path.Combine(outDir, "journal-journee.txt");
        void Log(string what) { string l = $"{clock.Elapsed:mm\\:ss} {what}"; Console.WriteLine(l); try { File.AppendAllText(journal, l + "\n"); } catch { } }
        bool Late(double minutes) => clock.Elapsed.TotalMinutes > minutes;
        void Check(bool ok, string what) { Log((ok ? "OK    " : "ÉCHEC ") + what); if (!ok) failures++; }
        void Shot(string name) { try { Capture.Screen().ToFile(Path.Combine(outDir, $"j{++shot:00}-{name}.png")); } catch (Exception e) { Console.WriteLine("capture impossible : " + e.Message); } }

        var trace = Path.Combine(outDir, "trace-journee.txt");
        var psi = new ProcessStartInfo(exe, $"\"{Path.GetFullPath(file)}\"") { UseShellExecute = false };
        psi.Environment["RI_TRACE"] = trace;
        var app = Application.Launch(psi);
        using var automation = new UIA3Automation();
        try
        {
            var window = app.GetMainWindow(automation, TimeSpan.FromSeconds(90));
            if (window is null) { Check(false, "fenêtre ouverte"); return 1; }
            window.SetForeground();
            try { window.Patterns.Window.Pattern.SetWindowVisualState(WindowVisualState.Maximized); } catch { }
            Thread.Sleep(1500);

            AutomationElement[] Cells(string col)
            {
                for (int k = 0; k < 20; k++)
                {
                    var all = window.FindAllDescendants(cf => cf.ByControlType(ControlType.Edit))
                        .Where(e => e.Properties.AutomationId.ValueOrDefault?.StartsWith("cell-") == true && (e.Properties.Name.ValueOrDefault ?? "").StartsWith(col)).ToArray();
                    if (all.Length > 0) return all;
                    Thread.Sleep(500);
                }
                return [];
            }
            string Value(AutomationElement e) { try { return e.Patterns.Value.Pattern.Value.Value ?? ""; } catch { return ""; } }
            string Focused() { try { return automation.FocusedElement()?.Properties.AutomationId.ValueOrDefault ?? ""; } catch { return ""; } }
            AutomationElement? Find(string name, int seconds = 8)
            {
                for (int k = 0; k < seconds * 4; k++)
                {
                    var e = window.FindFirstDescendant(cf => cf.ByName(name)) ?? automation.GetDesktop().FindFirstDescendant(cf => cf.ByName(name));
                    if (e != null) return e;
                    Thread.Sleep(250);
                }
                return null;
            }
            string Status() => window.FindFirstDescendant(cf => cf.ByAutomationId("StatusText"))?.Name ?? "";
            var screen = window.BoundingRectangle;
            bool Visible(Rectangle r) => r.Height > 4 && r.Top > screen.Top + 275 && r.Bottom < screen.Bottom - 60;
            Point Center(Rectangle r) => new(r.X + Math.Min(60, r.Width / 2), r.Y + r.Height / 2);
            // Faire défiler la page (barre de défilement de la zone des pages, comme un doigt qui fait glisser).
            void Wheel(int notches)
            {
                var scroller = window.FindFirstDescendant(cf => cf.ByAutomationId("PageScroller"));
                if (scroller != null && !scroller.Patterns.Scroll.IsSupported) scroller = null;
                if (scroller != null)
                    for (int k = 0; k < Math.Abs(notches); k++) scroller.Patterns.Scroll.Pattern.Scroll(ScrollAmount.NoAmount, notches < 0 ? ScrollAmount.SmallIncrement : ScrollAmount.SmallDecrement);
                else { var c = new Point(screen.X + screen.Width / 2, screen.Y + screen.Height / 2); Mouse.MoveTo(c); Mouse.Scroll(notches); }
                Thread.Sleep(700);
            }

            // Carte des clics : sur la zone de la page, chaque point du tableau où l'élément sous la souris n'est pas une case.
            void HitMap(string name)
            {
                var designations = Cells("col0").Select(e => e.BoundingRectangle).Where(Visible).ToList();
                var values = Cells("col").Select(e => e.BoundingRectangle).Where(Visible).ToList();
                if (designations.Count == 0) { Console.WriteLine("carte : aucune case visible"); return; }
                int x0 = designations.Min(r => r.Left) + 4, x1 = values.Max(r => r.Right) - 4;
                // Jamais dans la barre de la page (Retirer…, Ajouter une page) ni dans la barre d'outils : seulement la page.
                int y0 = Math.Max(designations.Min(r => r.Top) + 2, screen.Top + 275), y1 = Math.Min(designations.Max(r => r.Bottom) - 2, screen.Bottom - 60);
                var miss = new List<Point>(); int tot = 0;
                for (int y = y0; y < y1; y += 14)
                    for (int x = x0; x < x1; x += 90)
                    {
                        if (Late(20)) break;
                        tot++;
                        Mouse.Click(new Point(x, y)); Thread.Sleep(120);
                        if (!Focused().StartsWith("cell-")) miss.Add(new Point(x, y));
                    }
                Mouse.Click(new Point(screen.X + 20, screen.Y + screen.Height / 2)); Thread.Sleep(600);
                var path = Path.Combine(outDir, $"j{++shot:00}-carte-{name}.png");
                using (var bmp = Capture.Screen().Bitmap)
                using (var g = Graphics.FromImage(bmp))
                {
                    foreach (var p in miss) g.FillEllipse(Brushes.Red, p.X - 3 - screen.X, p.Y - 3 - screen.Y, 6, 6);
                    bmp.Save(path);
                }
                Log($"carte des clics {name} : {miss.Count} points sans case sur {tot}");
            }

            var first = Cells("col0");
            Check(first.Length > 0, $"cases affichées ({first.Length})");
            Shot("ouvert");
            HitMap("depart");

            // 1. Pavé dans une désignation imprimée (la 3e de la page) : clic, tout sélectionner, taper.
            var printed = first.Where(e => Value(e).Length > 3 && Visible(e.BoundingRectangle)).OrderBy(e => e.BoundingRectangle.Y).Skip(2).FirstOrDefault();
            if (printed != null)
            {
                string pid = printed.Properties.AutomationId;
                Mouse.Click(Center(printed.BoundingRectangle)); Thread.Sleep(400);
                Check(Focused() == pid, $"clic dans la désignation imprimée « {Value(printed)} » → saisie ouverte");
                Shot("saisie-ouverte");
                Keyboard.TypeSimultaneously(VirtualKeyShort.CONTROL, VirtualKeyShort.KEY_A);
                Keyboard.Type("Ensemble de bureau complet en chêne massif comprenant un grand plateau de +/- 180 cm, deux caissons à trois tiroirs fermant à clé, un retour d'angle, une desserte assortie et un fauteuil de direction en cuir noir sur roulettes, état d'usage avec quelques rayures, à enlever sur place par l'acheteur.");
                Thread.Sleep(800);
                Mouse.Click(new Point(screen.X + 20, screen.Y + screen.Height / 2)); Thread.Sleep(1200);
                Shot("pave");
                var after = window.FindFirstDescendant(cf => cf.ByAutomationId(pid));
                Check(after != null && Value(after).StartsWith("Ensemble de bureau"), "pavé enregistré dans la case");
            }

            // 1 bis. Fluidité : 5 fois « + » d'une case de lot, temps entre le clic et la case prête à taper.
            var waits = new List<long>();
            for (int k = 0; k < 5; k++)
            {
                var plusLot = window.FindAllDescendants(cf => cf.ByName("Ajouter une case de lot")).Where(e => Visible(e.BoundingRectangle)).OrderBy(e => e.BoundingRectangle.Y).FirstOrDefault();
                if (plusLot is null) { Log("pas de « + » de case de lot visible"); break; }
                var sw = Stopwatch.StartNew();
                Mouse.Click(Center(plusLot.BoundingRectangle));
                while (sw.ElapsedMilliseconds < 15000 && !Focused().StartsWith("lot-")) Thread.Sleep(30);
                waits.Add(sw.ElapsedMilliseconds);
                Log($"« + » case de lot {k + 1} : prête à taper en {sw.ElapsedMilliseconds} ms (focus {Focused()})");
                Keyboard.Type($"{70 + k}");
                Keyboard.Press(VirtualKeyShort.ESCAPE);
                Thread.Sleep(800);
            }
            if (waits.Count > 0) Log($"« + » case de lot : moyenne {waits.Average():0} ms, max {waits.Max()} ms");
            Shot("cases-de-lot");

            // 2. 50 lignes ajoutées sous la 2e désignation : clic droit › Ajouter des lignes… › 50 › Ajouter.
            var anchor = Cells("col0").Where(e => Value(e).Length > 3 && Visible(e.BoundingRectangle)).OrderBy(e => e.BoundingRectangle.Y).Skip(1).FirstOrDefault();
            Check(anchor != null, "ligne d'appui pour ajouter des lignes");
            if (anchor != null)
            {
                Mouse.Click(Center(anchor.BoundingRectangle), MouseButton.Right); Thread.Sleep(1200);
                var add = Find("Ajouter des lignes… (1, 5, 10, 50, 100…)");
                Shot("menu");
                Check(add != null, "menu : Ajouter des lignes…");
                add?.Click(); Thread.Sleep(1500);
                var fifty = Find("50");
                fifty?.Click(); Thread.Sleep(400);
                Shot("dialogue-50");
                var ok = Find("Ajouter");
                ok?.Click(); Thread.Sleep(5000);
                Shot("50-lignes");
                Log("statut : " + Status());
                Check(Status().Contains("50 ligne"), "50 lignes ajoutées");
            }

            // 3. Chaque ligne ajoutée : clic au milieu de la désignation, on écrit (courte / longue en alternant).
            int written = 0, refused = 0, scrolls = 0;
            var done = new HashSet<string>();
            while (written + refused < 60 && scrolls < 120 && !Late(12))
            {
                var next = Cells("col0 ajoutee").Where(e => !done.Contains(e.Properties.AutomationId) && Value(e).Length == 0 && Visible(e.BoundingRectangle))
                    .OrderBy(e => e.BoundingRectangle.Y).FirstOrDefault();
                if (next is null)
                {
                    Wheel(-3); scrolls++;
                    var all = Cells("col0 ajoutee");
                    var left = all.Where(e => !done.Contains(e.Properties.AutomationId) && Value(e).Length == 0).ToList();
                    Log($"défilement {scrolls} : {all.Length} cases ajoutées, {left.Count} vides restantes, la 1re à {(left.Count > 0 ? left[0].BoundingRectangle.ToString() : "-")}");
                    if (left.Count == 0) break;
                    continue;
                }
                string id = next.Properties.AutomationId;
                done.Add(id);
                var r = next.BoundingRectangle;
                Mouse.Click(Center(r)); Thread.Sleep(350);
                if (Focused() != id)
                {
                    refused++;
                    AutomationElement? under = null;
                    try { under = automation.FromPoint(Center(r)); } catch { }
                    Log($"ÉCHEC clic dans la ligne ajoutée {id} ({r}) : saisie non ouverte ; sous la souris : {under?.ControlType} « {under?.Name} » {under?.Properties.AutomationId.ValueOrDefault} ; focus : {Focused()}");
                    if (refused <= 5) Shot($"refus-{refused}");
                    continue;
                }
                written++;
                Log($"ligne ajoutée {written} : saisie ouverte ({r.Y})");
                Keyboard.Type(written % 2 == 1 ? $"ligne {written} courte"
                    : $"ligne {written} : une description bien plus longue avec plusieurs mots pour voir si la case passe à la ligne sans rien casser");
                Thread.Sleep(250);
                Keyboard.Press(VirtualKeyShort.TAB); Thread.Sleep(250);
                if (written == 1 || written % 10 == 0) Shot($"ecrit-{written}");
            }
            Log($"lignes ajoutées : écrites {written}, clic refusé {refused}");
            Check(refused == 0 && written >= 50, $"écrire dans chacune des 50 lignes ajoutées (écrites {written}, refus {refused})");
            Mouse.Click(new Point(screen.X + 20, screen.Y + screen.Height / 2)); Thread.Sleep(1200);
            HitMap("apres-ecriture");

            // 4. Supprimer 30 lignes ajoutées (clic droit › Supprimer cette ligne ajoutée).
            int removed = 0;
            for (int k = 0; k < 45 && removed < 30 && !Late(18); k++)
            {
                var line = Cells("col0 ajoutee").Where(e => Visible(e.BoundingRectangle)).OrderBy(e => e.BoundingRectangle.Y).FirstOrDefault();
                if (line is null) { Wheel(3); continue; }
                Mouse.Click(Center(line.BoundingRectangle), MouseButton.Right); Thread.Sleep(900);
                var del = Find("Supprimer cette ligne ajoutée", 4);
                if (del is null) { Keyboard.Press(VirtualKeyShort.ESCAPE); Thread.Sleep(300); Console.WriteLine("pas de « Supprimer cette ligne ajoutée » sur " + line.Properties.AutomationId); Wheel(-2); continue; }
                del.Click(); Thread.Sleep(1500);
                removed++;
            }
            Shot("30-supprimees");
            Check(removed == 30, $"30 lignes ajoutées supprimées ({removed})");
            HitMap("apres-suppression");

            // 5. Annuler 3 fois puis vérifier qu'on écrit toujours dans une ligne ajoutée.
            for (int k = 0; k < 3; k++) { Keyboard.TypeSimultaneously(VirtualKeyShort.CONTROL, VirtualKeyShort.KEY_Z); Thread.Sleep(1500); }
            var again = Cells("col0 ajoutee").Where(e => Visible(e.BoundingRectangle)).OrderBy(e => e.BoundingRectangle.Y).FirstOrDefault();
            if (again != null)
            {
                Mouse.Click(Center(again.BoundingRectangle)); Thread.Sleep(400);
                Check(Focused() == again.Properties.AutomationId, "après annuler : clic dans une ligne ajoutée → saisie ouverte");
                Keyboard.Type(" retouche");
                Thread.Sleep(500);
                Shot("apres-annuler");
            }
            Thread.Sleep(2500);
        }
        catch (Exception e)
        {
            Console.WriteLine("ÉCHEC exception : " + e);
            Shot("exception");
            failures++;
        }
        finally
        {
            try { app.Close(); Thread.Sleep(1500); if (!app.HasExited) app.Kill(); } catch { }
        }
        if (File.Exists(trace))
        {
            var lines = File.ReadAllLines(trace);
            Console.WriteLine("--- temps (trace) ---\n" + string.Join("\n", lines.Where(l => l.Contains(" temps ")).Take(80)));
            try { File.WriteAllLines(Path.Combine(outDir, "temps-journee.txt"), lines.Where(l => l.Contains(" temps "))); } catch { }
        }
        Console.WriteLine(failures == 0 ? "Journée de travail : tout est bon." : $"Journée de travail : {failures} échec(s).");
        return failures == 0 ? 0 : 1;
    }
}
