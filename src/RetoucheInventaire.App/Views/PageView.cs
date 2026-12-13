using Microsoft.UI;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Automation;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using RetoucheInventaire.App.Services;
using RetoucheInventaire.Core;
using RetoucheInventaire.Core.Analysis;
using RetoucheInventaire.Core.Export;
using RetoucheInventaire.Core.Imaging;
using RetoucheInventaire.Core.Model;
using Windows.Foundation;
using Windows.System;
using ModelPage = RetoucheInventaire.Core.Model.Page;

namespace RetoucheInventaire.App.Views;

/// <summary>
/// Une page à l'écran : l'image (recomposée si des rangées ont bougé) et, par-dessus, un champ par case, à sa place.
/// Les cases sont placées d'après la mise en page (<see cref="Arrangement"/>) : un lot 0 recollé après le dernier lot
/// s'édite là où il est affiché. Une case non modifiée est invisible (on voit l'original) ; une case modifiée masque
/// l'original et affiche le nouveau texte (noir ou en couleur), à la taille de l'imprimé.
/// </summary>
public sealed class PageView
{
    private static readonly SolidColorBrush Clear = new(Colors.Transparent);
    private static readonly SolidColorBrush Paper = new(Colors.White);
    private static readonly SolidColorBrush Ink = new(Colors.Black);
    private static readonly SolidColorBrush Accent = new(ColorHelper.FromArgb(255, 0, 103, 192));
    private static readonly SolidColorBrush LockFill = new(ColorHelper.FromArgb(48, 255, 140, 0));
    private static readonly SolidColorBrush LockStroke = new(ColorHelper.FromArgb(255, 220, 110, 0));
    private static readonly SolidColorBrush TrashFill = new(ColorHelper.FromArgb(255, 253, 236, 236));
    private static readonly SolidColorBrush TrashInk = new(ColorHelper.FromArgb(255, 180, 40, 40));
    private static readonly SolidColorBrush AddInk = new(ColorHelper.FromArgb(255, 154, 163, 173));
    private static readonly SolidColorBrush GripInk = new(ColorHelper.FromArgb(255, 74, 85, 96));
    private static readonly SolidColorBrush GripFill = new(ColorHelper.FromArgb(255, 238, 241, 244));
    private static readonly SolidColorBrush GripBorder = new(ColorHelper.FromArgb(255, 205, 211, 218));
    private static readonly TextBlock Meter = new() { FontFamily = new FontFamily("Times New Roman") };

    private const double LineHeightRatio = 1.15; // hauteur de ligne de Times New Roman, en em
    public const double GutterWidth = 112;

    private readonly Canvas _fieldLayer = new();
    private readonly Canvas _colorLayer = new() { IsHitTestVisible = false };
    private readonly Canvas _lotLayer = new();
    private readonly Canvas _strikeLayer = new() { IsHitTestVisible = false };
    private readonly Canvas _overlayLayer = new() { IsHitTestVisible = false };
    private readonly Canvas _selLayer = new() { IsHitTestVisible = false };
    private readonly Canvas _inputLayer = new() { IsHitTestVisible = false };
    /// <summary>Page ajoutée : « + » des lignes et des colonnes, « − » des traits.</summary>
    private readonly Canvas _addedLayer = new();
    /// <summary>Colonne des lots vide, à la hauteur d'une ligne : cliquer ajoute la case (et on tape le numéro).</summary>
    private readonly Canvas _zoneLayer = new();
    /// <summary>Mode Modifier : poignées ↕ des espaces vides (au-dessus de tout le reste).</summary>
    private readonly Canvas _gapLayer = new();
    private double _uiScale = 1;

    /// <summary>Essai automatique (variable RI_TRACE = fichier) : ce que reçoit la page pendant un glisser.</summary>
    private static readonly string? TraceFile = Environment.GetEnvironmentVariable("RI_TRACE");
    internal static void Trace(string what) { if (TraceFile != null) try { File.AppendAllText(TraceFile, $"{DateTime.Now:HH:mm:ss.fff} {what}\n"); } catch { /* sans importance */ } }
    private readonly Canvas _gutter = new() { Width = GutterWidth };
    private readonly Rectangle _focusFrame = new() { Stroke = Accent, StrokeThickness = 2, Visibility = Visibility.Collapsed, IsHitTestVisible = false };
    private readonly Rectangle _rubber = new() { Stroke = LockStroke, StrokeThickness = 2, Fill = LockFill, Visibility = Visibility.Collapsed };
    private readonly Rectangle _dropLine = new() { Height = 4, Fill = Accent, RadiusX = 2, RadiusY = 2, Visibility = Visibility.Collapsed };
    private readonly Rectangle _ghost = new() { Stroke = Accent, StrokeThickness = 2, Fill = new SolidColorBrush(ColorHelper.FromArgb(26, 10, 102, 194)), Visibility = Visibility.Collapsed };
    private readonly Border _loupe = new() { BorderBrush = Accent, BorderThickness = new Thickness(2), Background = Paper, Visibility = Visibility.Collapsed, IsHitTestVisible = false }; // la loupe ne bloque jamais le clic sur la ligne en dessous
    private readonly Dictionary<Field, TextBox> _boxes = [];
    private readonly Dictionary<Field, TextBlock> _colorTexts = [];
    private readonly Dictionary<Field, Brush> _paper = [];
    private readonly Dictionary<PrintedLine, TextBox> _lotBoxes = [];
    private readonly List<UIElement> _lockMarks = [];
    private readonly Func<bool> _lotsActive;
    private readonly Func<int, int?> _mapY, _unmapY;
    private Dictionary<Field, (Arrangement.ViewCell Cell, Arrangement.ViewLine Entry)> _place = [];
    private Arrangement.ViewPage _view;
    private Raster? _image;
    private Canvas? _grid;
    private WriteableBitmap? _bitmap;
    private Image? _background;
    private Point? _dragStart;
    private (Field Field, int Start, int End)? _selection;

    /// <summary>Image affichée (null pour les pages TXT/CSV/XLSX).</summary>
    public Raster? Image => _image;
    /// <summary>La page du projet affichée.</summary>
    public ModelPage Page => _view.Page;
    public Grid Root { get; }
    /// <summary>Ce qui est affiché : la colonne de gauche (poignées, lots), puis la page encadrée.</summary>
    public Grid Host { get; }

    public event Action<PageView, Field>? FieldFocused;
    public event Action<PageView, Field>? Edited;
    /// <summary>Juste avant la première modification d'une case (pour le retour en arrière).</summary>
    public event Action<PageView, Field>? BeforeEdit;
    /// <summary>Juste avant un changement des zones verrouillées.</summary>
    public event Action<PageView>? BeforeChange;
    public event Action<PageView>? LocksChanged;
    /// <summary>Numéro de lot tapé sur la page (ligne, valeur saisie).</summary>
    public event Action<PageView, PrintedLine, string>? LotChanged;
    /// <summary>Poubelle : cette ligne n'est pas un objet.</summary>
    public event Action<PageView, PrintedLine>? LotRemoved;
    /// <summary>« + » : ajouter une case de lot sur cette ligne.</summary>
    public event Action<PageView, PrintedLine>? LotAdded;
    /// <summary>Clic sur une écriture du tableau qui n'est sur aucune ligne : la rangée, le haut, le bas et l'encre (page).</summary>
    public event Action<PageView, Table, int, double, double, List<RectD>>? InkLineRequested;
    /// <summary>Clic sur une écriture hors des tableaux qui n'est sur aucune case : son encre (coordonnées de la page).</summary>
    public event Action<PageView, RectD>? LooseInkRequested;
    /// <summary>Rangée glissée : (tableau, rangée déplacée, rangée devant laquelle la poser ou null pour la fin).</summary>
    public event Action<PageView, Table, int, int?>? RowMoved;
    /// <summary>Poignée d'une ligne dans un bloc lâchée : (tableau, ligne, rangée avant laquelle la poser ou null : à la fin).</summary>
    public event Action<PageView, Table, PrintedLine, int?>? LineMoved;
    /// <summary>Poignée d'un lot 0 recollé lâchée : (tableau, lot 0, rangée avant laquelle le poser ou null : à la fin du tableau).</summary>
    public event Action<PageView, Table, Arrangement.Unit, int?>? UnitMoved;
    /// <summary>Numéro de lot glissé dans sa case : centre du numéro à l'ordonnée (page) donnée.</summary>
    public event Action<PageView, PrintedLine, Table, double>? LotPosChanged;
    /// <summary>Poignée ↕ (Modifier) : écart de la rangée (page, ligne, repère) réglé à la hauteur donnée.</summary>
    public event Action<PageView, ModelPage, PrintedLine, string, int>? GapChanged;
    /// <summary>Page ajoutée : « + » au-dessus de la colonne c (la couper en deux).</summary>
    public event Action<PageView, Table, int>? ColumnAdded;
    /// <summary>Page ajoutée : « − » sous le trait k (réunir les colonnes k−1 et k).</summary>
    public event Action<PageView, Table, int>? ColumnRemoved;
    /// <summary>Page ajoutée : « Ajouter des lignes » sous le tableau (la ligne : la dernière du tableau).</summary>
    public event Action<PageView, PrintedLine>? RowsRequested;
    /// <summary>« Supprimer ces lignes » sur une sélection faite à la souris dans la marge de gauche.</summary>
    public event Action<PageView, List<PrintedLine>>? LinesDeleteRequested;
    /// <summary>Colonne des lots tracée (vrai) ou non (faux) sur une rangée sans case (« + » / corbeille dans la colonne).</summary>
    public event Action<PageView, Table, List<int>, bool>? FrameToggled;
    /// <summary>Réglage « colonne tracée » du projet.</summary>
    public Func<bool>? LotFrameEnabled { get; set; }

    /// <summary>Une action du menu « Ligne » (clic droit, appui long ou bouton « Ligne ») : dupliquer, séparer…</summary>
    public sealed record LineCommand(string Label, string Hint, string Glyph, Action Run, bool Danger = false);

    /// <summary>Actions proposées pour une case, ajoutées en tête du menu Couper / Copier / Coller de la case.</summary>
    public Func<Field, IReadOnlyList<LineCommand>>? LineCommands { get; set; }

    private const string LineTag = "ligne";
    /// <summary>Menu de toutes les cases de la page (Couper, Copier, Coller… et les actions « Ligne »).</summary>
    private readonly TextCommandBarFlyout _textMenu = new() { AlwaysExpanded = true };
    /// <summary>Case appuyée au bouton droit (la barre de la case qui apparaît peut décaler la page sous le pointeur).</summary>
    private (Field Field, long At)? _rightPress;

    public PageView(Arrangement.ViewPage view, Raster? display, Func<bool> lotsActive, Func<int, int?> mapY, Func<int, int?> unmapY)
    {
        _view = view;
        _image = display;
        _lotsActive = lotsActive;
        _mapY = mapY;
        _unmapY = unmapY;
        SetPlacement(view);
        Root = new PageGrid { Width = view.Width, Height = view.Height, Background = Paper, HorizontalAlignment = HorizontalAlignment.Center };
        if (display != null)
        {
            _bitmap = WinImaging.ToBitmap(display);
            _background = new Image { Source = _bitmap, Width = view.Width, Height = view.Height, Stretch = Stretch.Fill };
            Root.Children.Add(_background);
        }
        else
            Root.Children.Add(_grid = DrawGrid());
        _gutter.Height = view.Height;
        Host = new Grid { HorizontalAlignment = HorizontalAlignment.Center };
        Host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Host.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        var frame = new Border
        {
            BorderBrush = new SolidColorBrush(ColorHelper.FromArgb(255, 200, 200, 200)),
            BorderThickness = new Thickness(1),
            Child = Root,
            VerticalAlignment = VerticalAlignment.Top,
        };
        Grid.SetColumn(frame, 1);
        Host.Children.Add(_gutter);
        Host.Children.Add(frame);
        // Sélection de plusieurs lignes : appuyer dans la marge de gauche et glisser (Maj + clic pour étendre).
        _gutter.Background = new SolidColorBrush(Colors.Transparent);
        _gutter.PointerPressed += Gutter_PointerPressed;
        _gutter.PointerMoved += Gutter_PointerMoved;
        _gutter.PointerReleased += Gutter_PointerReleased;
        _gutter.PointerCaptureLost += (_, _) => _selecting = false;
        _gutter.RightTapped += (_, e) => { if (_picked.Count > 0) { e.Handled = true; ShowSelectionMenu(_gutter, e.GetPosition(_gutter)); } };
        Root.Children.Add(_fieldLayer);
        Root.Children.Add(_colorLayer);
        Root.Children.Add(_zoneLayer);
        Root.Children.Add(_lotLayer);
        Root.Children.Add(_strikeLayer);
        Root.Children.Add(_overlayLayer);
        Root.Children.Add(_selLayer);
        Root.Children.Add(_addedLayer);
        Root.Children.Add(_inputLayer);
        Root.Children.Add(_gapLayer);

        // Clic (ou appui) n'importe où dans le tableau, hors d'une case : la case la plus proche s'ouvre à la saisie
        // (espace au-dessus du texte, entre deux lignes, bas d'une rangée…). Plus jamais de clic qui ne fait rien.
        Root.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler(OnPagePressed), false);
        Root.RightTapped += OnPageRightTapped;
        // Curseur de texte partout dans les tableaux : tout ce qui est écrit se touche.
        Root.PointerMoved += (_, e) =>
        {
            if (Root is not PageGrid g || InsideTextBox(e.OriginalSource)) return;
            var p = e.GetCurrentPoint(Root).Position;
            g.SetCursor(!MoveMode && InTable(p.X, p.Y) ? Microsoft.UI.Input.InputSystemCursorShape.IBeam : Microsoft.UI.Input.InputSystemCursorShape.Arrow);
        };

        _textMenu.Opening += OnTextMenuOpening;
        _inputLayer.PointerPressed += OnLockPressed;
        _inputLayer.PointerMoved += OnLockMoved;
        _inputLayer.PointerReleased += OnLockReleased;
        _inputLayer.PointerCanceled += (_, _) => { _dragStart = null; _rubber.Visibility = Visibility.Collapsed; };

        Build();
    }

    private void SetPlacement(Arrangement.ViewPage view)
    {
        _view = view;
        _place = [];
        foreach (var entry in view.Lines)
            foreach (var cell in entry.Cells) _place[cell.Field] = (cell, entry);
    }

    /// <summary>Reconstruit les champs et repères (après un verrouillage ou un changement de type de ligne).</summary>
    public void Refresh()
    {
        _fieldLayer.Children.Clear();
        _colorLayer.Children.Clear();
        _overlayLayer.Children.Clear();
        _lockMarks.Clear();
        _boxes.Clear();
        _colorTexts.Clear();
        _paper.Clear();
        Build();
    }

    public void SetLockMode(bool on)
    {
        _inputLayer.Background = on ? Clear : null;
        _inputLayer.IsHitTestVisible = on;
    }

    public void Revert(Field field)
    {
        if (_boxes.TryGetValue(field, out var tb)) tb.Text = ToBox(field.OriginalText);
        else
        {
            Strikes.Adjust(field, field.Text, field.OriginalText);
            field.Text = field.OriginalText;
        }
        RefreshStrikes();
        RefreshColors();
    }

    public void Focus(Field field)
    {
        if (_boxes.TryGetValue(field, out var tb)) tb.Focus(FocusState.Programmatic);
    }

    public bool Shows(Field field) => _boxes.ContainsKey(field);

    public PrintedLine? LineOf(Field f) => _place.TryGetValue(f, out var p) ? p.Entry.Line : null;

    /// <summary>Ligne affichée d'une case (avec sa page d'origine : un lot 0 vient peut-être d'une autre page).</summary>
    public Arrangement.ViewLine? EntryOf(Field f) => _place.TryGetValue(f, out var p) ? p.Entry : null;

    /// <summary>Morceau sélectionné dans la case (vide : toute la case).</summary>
    public (int Start, int End) SelectionFor(Field f) =>
        _selection is { } s && s.Field == f ? (s.Start, s.End) : (0, 0);

    /// <summary>Remplace l'image affichée.</summary>
    public void SetDisplay(Raster display)
    {
        _image = display;
        _paper.Clear();
        if (_background is null) return;
        _bitmap = WinImaging.ToBitmap(display);
        _background.Source = _bitmap;
        _background.Height = display.Height;
    }

    private void Build()
    {
        DrawLockZones();
        foreach (var (f, p) in _place)
            if (!f.Locked) AddField(f, p.Cell);
        _overlayLayer.Children.Add(_focusFrame);
        _overlayLayer.Children.Add(_rubber);
        _overlayLayer.Children.Add(_ghost);
        _overlayLayer.Children.Add(_dropLine);
        _overlayLayer.Children.Add(_loupe);
        RefreshLots();
        RefreshStrikes();
        RefreshColors();
        DrawAddedControls();
    }

    /// <summary>
    /// Nouvelle mise en page (rangée agrandie, total recalculé…) : tout est replacé sans quitter la case en cours.
    /// Si d'autres cases apparaissent ou disparaissent, la page est reconstruite.
    /// </summary>
    public void Relayout(Arrangement.ViewPage view, Raster? display)
    {
        var before = _place.Keys.ToHashSet();
        SetPlacement(view);
        bool same = before.SetEquals(_place.Keys);
        Root.Width = view.Width;
        Root.Height = view.Height;
        _gutter.Height = view.Height;
        if (display != null) SetDisplay(display);
        if (_grid != null)
        {
            int i = Root.Children.IndexOf(_grid);
            _grid = DrawGrid();
            if (i >= 0) Root.Children[i] = _grid;
        }
        _paper.Clear();
        if (!same) { Refresh(); return; }
        foreach (var (f, tb) in _boxes)
        {
            Layout(tb, f);
            ApplyVisual(tb, f, tb.FocusState != FocusState.Unfocused);
            if (tb.FocusState == FocusState.Unfocused) ScrollToTop(tb);
        }
        DrawLockZones();
        UpdateLots();
        RefreshStrikes();
        RefreshColors();
        DrawAddedControls();
    }

    // ---------- Page ajoutée : « + » des lignes et des colonnes ----------

    /// <summary>Zoom de la page : les boutons de la page ajoutée gardent la même taille à l'écran.</summary>
    public void SetUiScale(float zoom)
    {
        double was = _uiScale;
        _uiScale = Math.Clamp(1 / Math.Max(0.15, zoom), 1, 2.5);
        if (MoveMode && Math.Abs(was - _uiScale) > 0.05) DrawGapHandles();
        foreach (var b in _addedLayer.Children.OfType<Button>()) b.RenderTransform = new ScaleTransform { ScaleX = _uiScale, ScaleY = _uiScale };
    }

    /// <summary>
    /// Page ajoutée (vierge, objets inventoriés à la main) : un « + » à droite de chaque rangée (menu de la ligne : ligne au-dessus,
    /// en dessous, plus haute, case de lot…), un « + » au-dessus de chaque colonne (la couper en deux) et un « − » sous chaque
    /// trait intérieur (réunir deux colonnes). Toujours visibles.
    /// </summary>
    private void DrawAddedControls()
    {
        _addedLayer.Children.Clear();
        // Plus de « + » / corbeille dans la colonne : un seul « + » (marge) ; tracer ou non la colonne : clic droit sur la ligne.
        var A = _view.Page.Added;
        Button Make(string glyph, string tip, double cx, double cy, bool danger, Action<Button> click)
        {
            var b = new Button
            {
                Width = 30, Height = 30, Padding = new Thickness(0), CornerRadius = new CornerRadius(15),
                Content = new FontIcon { Glyph = glyph, FontSize = 14 },
                Background = new SolidColorBrush(Colors.White),
                Foreground = danger ? TrashInk : Accent,
                BorderBrush = danger ? TrashInk : Accent, BorderThickness = new Thickness(1.5),
                RenderTransformOrigin = new Point(0.5, 0.5),
                RenderTransform = new ScaleTransform { ScaleX = _uiScale, ScaleY = _uiScale },
            };
            ToolTipService.SetToolTip(b, tip);
            Canvas.SetLeft(b, cx - 15);
            Canvas.SetTop(b, cy - 15);
            b.Click += (_, _) => click(b);
            _addedLayer.Children.Add(b);
            return b;
        }
        if (A is null) return;
        for (int ti = 0; ti < _view.Tables.Count; ti++)
        {
            var vt = _view.Tables[ti];
            if (ti >= A.Tables.Count || A.Tables[ti] is not { } info || vt.Strips.Count == 0) continue;
            var t = vt.Table;
            var xs = t.ColumnXs;
            int tableIndex = ti;
            // Colonnes : au-dessus du filet du haut (ou juste en dessous s'il n'y a pas la place).
            double top = vt.RowYs[0];
            double cy = top - 22 >= 8 ? top - 22 : top + 18;
            for (int c = 0; c + 1 < xs.Count; c++)
            {
                int col = c;
                if (xs[c + 1] - xs[c] >= 2 * AddedPage.MinColumn)
                    Make("\uE710", "Ajouter une colonne (couper celle-ci en deux)", (xs[c] + xs[c + 1]) / 2, cy, false, _ => ColumnAdded?.Invoke(this, t, col));
            }
            // Traits intérieurs : « − » sous le filet du bas.
            double bottom = vt.RowYs[^1];
            double by = bottom + 22 <= _view.Height - 8 ? bottom + 22 : bottom - 18;
            if (xs.Count > 3)
                for (int k = 1; k + 1 < xs.Count; k++)
                {
                    int rule = k;
                    Make("\uE738", "Retirer ce trait (réunir les deux colonnes)", xs[k], by, true, _ => ColumnRemoved?.Invoke(this, t, rule));
                }
            // « Ajouter des lignes » sous le tableau (à gauche, loin des « − »).
            var lastStrip = vt.Strips.Where(st => st.R >= info.Head).OrderBy(st => st.Bottom).LastOrDefault();
            var lastLine = lastStrip != null && lastStrip.R < t.Rows.Count ? t.Rows[lastStrip.R].Lines.FirstOrDefault(l => !l.Deleted && l.Cells.Count > 0) : null;
            if (lastLine != null)
            {
                bool clash = xs.Count > 3 && xs.Skip(1).Take(xs.Count - 2).Any(x => x < xs[0] + 220);
                var content = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 4 };
                content.Children.Add(new FontIcon { Glyph = "\uE710", FontSize = 13 });
                content.Children.Add(new TextBlock { Text = "Ajouter des lignes", FontWeight = FontWeights.SemiBold });
                var rb = new Button
                {
                    Height = 30, Padding = new Thickness(10, 0, 12, 0), CornerRadius = new CornerRadius(15), Content = content,
                    Background = new SolidColorBrush(Colors.White), Foreground = Accent, BorderBrush = Accent, BorderThickness = new Thickness(1.5),
                    RenderTransformOrigin = new Point(0, 0.5), RenderTransform = new ScaleTransform { ScaleX = _uiScale, ScaleY = _uiScale },
                };
                ToolTipService.SetToolTip(rb, "Ajouter 1, 5, 10, 15… lignes vides sous le tableau");
                Canvas.SetLeft(rb, xs[0]);
                Canvas.SetTop(rb, (clash ? by + 36 : by) - 15);
                var target = lastLine;
                rb.Click += (_, _) => RowsRequested?.Invoke(this, target);
                _addedLayer.Children.Add(rb);
            }
            // Lignes : à droite du tableau, au milieu de chaque rangée (pas l'en-tête).
            double right = xs[^1];
            double cx = right + 24 <= _view.Width - 4 ? right + 22 : _view.Width - 18;
            foreach (var st in vt.Strips)
            {
                if (st.R < info.Head || st.R >= t.Rows.Count) continue;
                var line = t.Rows[st.R].Lines.FirstOrDefault(l => !l.Deleted && l.Cells.Count > 0);
                if (line is null) continue;
                Make("\uE710", "Ligne : ajouter au-dessus, en dessous, plus haute, case de lot…", cx, (st.Top + st.Bottom) / 2, false, b => ShowLineCommands(line.Cells[0], b));
            }
        }
    }

    /// <summary>Dans la colonne des lots, sur chaque rangée sans case sous le 1er objet : corbeille (ne pas tracer ici) ou « + ».</summary>
    private void DrawFrameToggles()
    {
        if (!_lotsActive() || LotFrameEnabled?.Invoke() == false || MoveMode) return;
        double w = Lots.ColumnWidth(_view.Page);
        foreach (var vt in _view.Tables)
        {
            var t = vt.Table;
            if (t.LotsOff || vt.Strips.Count == 0) continue;
            foreach (var (rows, framed) in LotColumn.FrameToggles(t))
            {
                var ss = vt.Strips.Where(s => rows.Contains(s.R)).ToList();
                if (ss.Count == 0) continue;
                var st = new Arrangement.Strip(rows[0], ss.Min(s => s.Top), ss.Max(s => s.Bottom));
                var b = new Button
                {
                    Width = 24, Height = 24, Padding = new Thickness(0), CornerRadius = new CornerRadius(12), Opacity = 0.6,
                    Content = new FontIcon { Glyph = framed ? "\uE74D" : "\uE710", FontSize = 11 },
                    Background = new SolidColorBrush(Colors.White), Foreground = framed ? TrashInk : Accent,
                    BorderBrush = framed ? TrashInk : Accent, BorderThickness = new Thickness(1),
                    RenderTransformOrigin = new Point(0.5, 0.5), RenderTransform = new ScaleTransform { ScaleX = _uiScale, ScaleY = _uiScale },
                };
                ToolTipService.SetToolTip(b, framed ? "Ne pas tracer la colonne des lots sur cette rangée" : "Tracer la colonne des lots sur cette rangée");
                Canvas.SetLeft(b, Lots.TableLeft(t) - w / 2 - 12);
                Canvas.SetTop(b, (st.Top + st.Bottom) / 2 - 12);
                bool on = !framed;
                b.Click += (_, _) => FrameToggled?.Invoke(this, t, rows, on);
                _addedLayer.Children.Add(b);
            }
        }
    }

    /// <summary>Menu de la ligne (mêmes actions que le clic droit) sous le bouton « + ».</summary>
    private void ShowLineCommands(Field f, FrameworkElement anchor, Point? at = null)
    {
        if (LineCommands is null) return;
        var menu = new MenuFlyout();
        // Clic droit sur une ligne de la sélection : « Supprimer ces lignes » en premier.
        if (_picked.Count > 1 && _picked.Any(l => l.Cells.Contains(f)))
        {
            AddSelectionItems(menu);
            menu.Items.Add(new MenuFlyoutSeparator());
        }
        foreach (var c in LineCommands(f))
        {
            var item = new MenuFlyoutItem { Text = c.Label, Icon = new FontIcon { Glyph = c.Glyph } };
            if (c.Danger) item.Foreground = TrashInk;
            ToolTipService.SetToolTip(item, c.Hint);
            item.Click += (_, _) => c.Run();
            menu.Items.Add(item);
        }
        if (menu.Items.Count > 0)
        {
            if (at is Point p) menu.ShowAt(anchor, new Microsoft.UI.Xaml.Controls.Primitives.FlyoutShowOptions { Position = p });
            else menu.ShowAt(anchor);
        }
    }

    // ---------- Sélection de plusieurs lignes (marge de gauche) ----------

    private readonly List<PrintedLine> _picked = [];
    private bool _selecting;
    private int _selFrom = -1, _selTo = -1;

    /// <summary>Lignes sélectionnées à la souris, de haut en bas.</summary>
    public IReadOnlyList<PrintedLine> SelectedLines => _picked;

    /// <summary>Lignes qu'on peut sélectionner, de haut en bas, avec leur bande à l'écran.</summary>
    private List<(Arrangement.ViewLine Entry, RectD Band)> Selectable()
    {
        var list = new List<(Arrangement.ViewLine, RectD)>();
        foreach (var e in _view.Lines)
        {
            if (e.Line.OutsideTable || e.CarriedOnly || e.Line.Cells.Count == 0 || e.Line.Deleted || e.Line.Kind == LineKind.EnTete) continue;
            if (LineBand(e) is not RectD b) continue;
            double left = e.Cells.Min(c => PageLayout.BaseBox(e.Line, c.Field).X + c.Dx);
            double right = e.Cells.Max(c => PageLayout.BaseBox(e.Line, c.Field).Right + c.Dx);
            list.Add((e, new RectD(left, b.Y, Math.Max(1, right - left), b.Height + Math.Max(0, e.Line.Extra))));
        }
        return [.. list.OrderBy(x => x.Item2.Y)];
    }

    private static int IndexAt(List<(Arrangement.ViewLine Entry, RectD Band)> list, double y)
    {
        int best = -1;
        double bestD = double.MaxValue;
        for (int i = 0; i < list.Count; i++)
        {
            var b = list[i].Band;
            double d = y < b.Y ? b.Y - y : y > b.Bottom ? y - b.Bottom : 0;
            if (d < bestD) { bestD = d; best = i; }
        }
        return best;
    }

    private void Gutter_PointerPressed(object sender, PointerRoutedEventArgs e)
    {
        var pt = e.GetCurrentPoint(_gutter);
        if (!pt.Properties.IsLeftButtonPressed || MoveMode) return;
        var list = Selectable();
        int i = IndexAt(list, pt.Position.Y);
        if (i < 0) return;
        bool extend = (e.KeyModifiers & Windows.System.VirtualKeyModifiers.Shift) != 0 && _selFrom >= 0;
        if (!extend) _selFrom = i;
        _selTo = i;
        _selecting = true;
        _gutter.CapturePointer(e.Pointer);
        UpdateSelection(list);
        e.Handled = true;
    }

    private void Gutter_PointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (!_selecting) return;
        var list = Selectable();
        int i = IndexAt(list, e.GetCurrentPoint(_gutter).Position.Y);
        if (i < 0 || i == _selTo) return;
        _selTo = i;
        UpdateSelection(list);
    }

    private void Gutter_PointerReleased(object sender, PointerRoutedEventArgs e)
    {
        if (!_selecting) return;
        _selecting = false;
        _gutter.ReleasePointerCapture(e.Pointer);
        if (_picked.Count > 0) SelectionChanged?.Invoke(this, _picked.Count);
    }

    /// <summary>Nombre de lignes sélectionnées (0 = sélection retirée).</summary>
    public event Action<PageView, int>? SelectionChanged;

    private void UpdateSelection(List<(Arrangement.ViewLine Entry, RectD Band)> list)
    {
        _picked.Clear();
        _selLayer.Children.Clear();
        if (_selFrom < 0 || _selTo < 0) return;
        int a = Math.Min(_selFrom, _selTo), b = Math.Min(list.Count - 1, Math.Max(_selFrom, _selTo));
        var fill = new SolidColorBrush(ColorHelper.FromArgb(56, 10, 102, 194));
        var edge = new SolidColorBrush(ColorHelper.FromArgb(200, 10, 102, 194));
        for (int i = a; i <= b; i++)
        {
            var (entry, band) = list[i];
            if (!_picked.Contains(entry.Line)) _picked.Add(entry.Line);
            var r = new Microsoft.UI.Xaml.Shapes.Rectangle { Width = band.Width + 8, Height = band.Height + 6, Fill = fill, Stroke = edge, StrokeThickness = 1, RadiusX = 3, RadiusY = 3 };
            Canvas.SetLeft(r, band.X - 4);
            Canvas.SetTop(r, band.Y - 3);
            _selLayer.Children.Add(r);
        }
    }

    /// <summary>Sélection retirée (Échap, clic dans une case, action faite).</summary>
    public void ClearSelection()
    {
        bool had = _picked.Count > 0;
        _selFrom = _selTo = -1;
        _picked.Clear();
        _selLayer.Children.Clear();
        if (had) SelectionChanged?.Invoke(this, 0);
    }

    private void AddSelectionItems(MenuFlyout menu)
    {
        var lines = _picked.ToList();
        var del = new MenuFlyoutItem { Text = $"Supprimer ces {lines.Count} ligne(s)", Icon = new FontIcon { Glyph = "\uE74D" }, Foreground = TrashInk };
        ToolTipService.SetToolTip(del, "Les lignes sélectionnées disparaissent d'un coup, ce qui suit remonte. ↶ pour annuler.");
        del.Click += (_, _) => LinesDeleteRequested?.Invoke(this, lines);
        menu.Items.Add(del);
        var none = new MenuFlyoutItem { Text = "Désélectionner", Icon = new FontIcon { Glyph = "\uE711" } };
        none.Click += (_, _) => ClearSelection();
        menu.Items.Add(none);
    }

    private void ShowSelectionMenu(FrameworkElement anchor, Point at)
    {
        var menu = new MenuFlyout();
        AddSelectionItems(menu);
        menu.ShowAt(anchor, new Microsoft.UI.Xaml.Controls.Primitives.FlyoutShowOptions { Position = at });
    }

    /// <summary>Textes changés ailleurs (totaux recalculés) : les cases affichées suivent.</summary>
    public void SyncFields(IEnumerable<Field> fields)
    {
        foreach (var f in fields)
        {
            if (!_boxes.TryGetValue(f, out var tb) || tb.FocusState != FocusState.Unfocused) continue;
            if (FromBox(tb.Text) != f.Text) tb.Text = ToBox(f.Text);
            Layout(tb, f);
            ApplyVisual(tb, f, false);
        }
        RefreshStrikes();
        RefreshColors();
    }

    // ---------- Zones verrouillées ----------

    private void DrawLockZones()
    {
        foreach (var mark in _lockMarks) _overlayLayer.Children.Remove(mark);
        _lockMarks.Clear();
        foreach (var zone in Page.LockZones)
        {
            int? y = _mapY((int)Math.Round(zone.Y));
            if (y is null) continue;
            AddLockZone(zone with { Y = y.Value });
        }
    }

    private void AddLockZone(RectD z)
    {
        var rect = new Rectangle
        {
            Width = z.Width, Height = z.Height, Fill = LockFill, Stroke = LockStroke, StrokeThickness = 2,
            StrokeDashArray = new DoubleCollection { 4, 3 },
        };
        Canvas.SetLeft(rect, z.X);
        Canvas.SetTop(rect, z.Y);
        _overlayLayer.Children.Insert(0, rect);
        _lockMarks.Add(rect);
        var icon = new FontIcon { Glyph = "", FontSize = 18, Foreground = LockStroke };
        Canvas.SetLeft(icon, z.X + 4);
        Canvas.SetTop(icon, z.Y + 4);
        _overlayLayer.Children.Insert(0, icon);
        _lockMarks.Add(icon);
    }

    // ---------- Numéros de lot ----------

    /// <summary>Numéros écrits sur la page, dans la colonne (modifiables au doigt), puis la colonne de gauche.</summary>
    public void RefreshLots()
    {
        var focused = _lotBoxes.FirstOrDefault(p => p.Value.FocusState != FocusState.Unfocused).Key;
        _lotLayer.Children.Clear();
        _lotBoxes.Clear();
        foreach (var entry in _view.Lines)
            if (entry.LotBox is RectD box) AddLotBox(entry, box);
        if (focused != null && _lotBoxes.TryGetValue(focused, out var again)) again.Focus(FocusState.Programmatic);
        RefreshGutter();
    }

    private void AddLotBox(Arrangement.ViewLine entry, RectD box)
    {
        var line = entry.Line;
        var tb = new TextBox
        {
            Style = (Style)Application.Current.Resources["FieldBox"],
            Text = line.Lot,
            Width = Math.Max(1, box.Width),
            Height = Math.Max(1, box.Height),
            TextAlignment = TextAlignment.Center,
            Foreground = Ink,
            Background = Clear,
        };
        var scope = new InputScope();
        scope.Names.Add(new InputScopeName(InputScopeNameValue.Number));
        tb.InputScope = scope;
        AutomationProperties.SetName(tb, "Numéro de lot");
        AutomationProperties.SetAutomationId(tb, "lot-" + (line.Cells.FirstOrDefault()?.Id ?? ""));
        Canvas.SetLeft(tb, box.X);
        Canvas.SetTop(tb, box.Y);
        LayoutLot(tb, line, box);

        // Le numéro est enregistré quand on quitte la case (Entrée ou toucher ailleurs) ; rien d'autre ne change.
        void Commit()
        {
            if (tb.Text.Trim() != line.Lot) LotChanged?.Invoke(this, line, tb.Text);
        }
        tb.LostFocus += (_, _) => Commit();
        tb.KeyDown += (_, e) =>
        {
            if (e.Key != VirtualKey.Enter) return;
            e.Handled = true;
            Commit();
        };
        // Clic droit sur la case : place du numéro (haut, milieu, bas) ou retirer la case (pas le menu copier / coller du texte).
        tb.ContextFlyout = null;
        tb.ContextRequested += (_, e) => { e.Handled = true; if (line.Cells.Count > 0) ShowLineCommands(line.Cells[0], tb); };
        _lotBoxes[line] = tb;
        AutomationProperties.SetAutomationId(tb, "lot-" + (line.Cells.FirstOrDefault()?.Id ?? ""));
        // Toute la case de lot (même au-dessus ou en dessous du numéro) : clic droit, et le numéro se glisse à la souris.
        if (Lots.LotZone(entry) is { } zone)
        {
            var area = new Border
            {
                Width = Math.Max(1, box.Width), Height = Math.Max(1, zone.Bottom - zone.Top),
                Background = new SolidColorBrush(Colors.Transparent), CornerRadius = new CornerRadius(3),
                BorderBrush = Accent, BorderThickness = new Thickness(0),
            };
            ToolTipService.SetToolTip(area, "Glisser le numéro vers le haut ou le bas pour le placer dans sa case ; clic droit : plus de choix");
            AutomationProperties.SetName(area, "Case du lot");
            AutomationProperties.SetAutomationId(area, "case-" + (line.Cells.FirstOrDefault()?.Id ?? ""));
            Canvas.SetLeft(area, box.X);
            Canvas.SetTop(area, zone.Top);
            area.PointerEntered += (_, _) => { area.Background = new SolidColorBrush(ColorHelper.FromArgb(16, 0, 103, 192)); area.BorderThickness = new Thickness(1); };
            area.PointerExited += (_, _) => { area.Background = new SolidColorBrush(Colors.Transparent); area.BorderThickness = new Thickness(0); };
            area.RightTapped += (_, e) => { e.Handled = true; if (line.Cells.Count > 0) ShowLineCommands(line.Cells[0], area, e.GetPosition(area)); };
            // Au-dessus du numéro (une case de texte garde la souris pour sélectionner) : un clic met le curseur dans le numéro,
            // un glisser le déplace.
            _lotLayer.Children.Add(tb);
            _lotLayer.Children.Add(area);
            LotDrag(area, tb, entry, zone, true);
            return;
        }
        _lotLayer.Children.Add(tb);
    }

    /// <summary>Glisser le numéro de lot dans sa case (vers le haut ou le bas) ; un simple clic dans la case met le curseur dedans.</summary>
    private void LotDrag(UIElement target, TextBox tb, Arrangement.ViewLine entry, (double Top, double Bottom) zone, bool isZone)
    {
        bool pressed = false, dragging = false;
        double y0 = 0, top0 = 0;
        double h = entry.LotBox!.Value.Height;
        target.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, e) =>
        {
            var pt = e.GetCurrentPoint(Root);
            if (!pt.Properties.IsLeftButtonPressed) return;
            pressed = true; dragging = false;
            Trace($"numéro appui {entry.Line.Lot}");
            y0 = pt.Position.Y;
            top0 = Canvas.GetTop(tb);
            if (isZone) { target.CapturePointer(e.Pointer); e.Handled = true; }
        }), true);
        target.AddHandler(UIElement.PointerMovedEvent, new PointerEventHandler((_, e) =>
        {
            if (!pressed) return;
            double dy = e.GetCurrentPoint(Root).Position.Y - y0;
            if (!dragging && Math.Abs(dy) < 6) return;
            if (!dragging)
            {
                dragging = true;
                if (!isZone) target.CapturePointer(e.Pointer);
                tb.BorderBrush = Accent;
                tb.BorderThickness = new Thickness(2);
            }
            Canvas.SetTop(tb, Math.Min(zone.Bottom - h, Math.Max(zone.Top, top0 + dy)));
            e.Handled = true;
        }), true);
        void End(bool ok)
        {
            if (!pressed) return;
            pressed = false;
            if (dragging)
            {
                dragging = false;
                tb.BorderThickness = new Thickness(0);
                Trace($"numéro lâché ok={ok} haut={Canvas.GetTop(tb):0}");
                if (ok) LotPosChanged?.Invoke(this, entry.Line, entry.Table, Canvas.GetTop(tb) + h / 2 - entry.Dy);
                else Canvas.SetTop(tb, top0);
            }
            else if (ok && isZone) { tb.Focus(FocusState.Pointer); tb.SelectionStart = tb.Text.Length; }
        }
        target.AddHandler(UIElement.PointerReleasedEvent, new PointerEventHandler((_, e) => { bool was = pressed; End(true); if (was) target.ReleasePointerCapture(e.Pointer); }), true);
        target.PointerCanceled += (_, _) => End(false);
        target.PointerCaptureLost += (_, _) => { if (dragging) End(true); else pressed = false; };
    }

    /// <summary>Taille du numéro : celle du texte de l'objet, réduite si la colonne est étroite ; à la hauteur de la ligne.</summary>
    private void LayoutLot(TextBox tb, PrintedLine line, RectD box)
    {
        var c0 = line.Cells[0];
        double size = Math.Max(5, Math.Min(BaseFontSize(c0, c0.Box.Height - line.Extra, false), box.Height / LineHeightRatio));
        string text = line.Lot.Length == 0 ? " " : line.Lot;
        while (size > 5 && Measure(text, size, false) > box.Width - 2) size -= 0.5;
        tb.FontSize = size;
        double top = Math.Clamp(box.CenterY - box.Y - 0.58 * size, 0, Math.Max(0, box.Height - LineHeightRatio * size));
        tb.Padding = new Thickness(0, top, 0, 0);
    }

    /// <summary>Après un changement : met les numéros en place sans quitter la case en cours de frappe.</summary>
    public void UpdateLots()
    {
        var boxes = _view.Lines.Where(e => e.LotBox != null).ToList();
        bool same = boxes.Count == _lotBoxes.Count && boxes.All(e => _lotBoxes.ContainsKey(e.Line));
        if (!same) { RefreshLots(); return; }
        foreach (var e in boxes)
        {
            var tb = _lotBoxes[e.Line];
            var box = e.LotBox!.Value;
            if (tb.FocusState == FocusState.Unfocused && tb.Text != e.Line.Lot) tb.Text = e.Line.Lot;
            Canvas.SetLeft(tb, box.X);
            Canvas.SetTop(tb, box.Y);
            tb.Width = Math.Max(1, box.Width);
            tb.Height = Math.Max(1, box.Height);
            LayoutLot(tb, e.Line, box);
        }
        RefreshGutter();
    }

    /// <summary>Met le curseur dans la case de lot de la ligne (juste ajoutée) : on tape le numéro tout de suite.</summary>
    public void FocusLot(PrintedLine line)
    {
        if (_lotBoxes.TryGetValue(line, out var tb)) tb.Focus(FocusState.Programmatic);
    }

    /// <summary>Repère de hauteur d'une ligne à l'écran : sa 1re ligne de texte.</summary>
    private static RectD? LineBand(Arrangement.ViewLine entry)
    {
        if (entry.Cells.Count == 0) return null;
        var c = entry.Cells[0];
        var b = PageLayout.BaseBox(entry.Line, c.Field);
        return b with { X = b.X + c.Dx, Y = b.Y + c.Dy };
    }

    /// <summary>Mode « Modifier » : poignées ⋮⋮ affichées (la poubelle et le « + » des lots sont masqués pendant ce temps).</summary>
    public bool MoveMode { get; private set; }

    public void SetMoveMode(bool on)
    {
        MoveMode = on;
        RefreshGutter();
        DrawAddedControls();
    }

    /// <summary>
    /// Colonne de gauche : type de ligne (T, Σ…) ; hors « Modifier » : poubelle sur les lignes numérotées, « + » sur les autres ;
    /// en « Modifier » : les poignées ⋮⋮ seules (rien d'autre à toucher à côté).
    /// </summary>
    public void RefreshGutter()
    {
        _gutter.Children.Clear();
        _zoneLayer.Children.Clear();
        double lotW = Lots.ColumnWidth(_view.Page);
        bool active = _lotsActive() && !MoveMode;
        foreach (var entry in _view.Lines)
        {
            var line = entry.Line;
            if (line.OutsideTable || entry.CarriedOnly || line.Cells.Count == 0) continue;
            if (LineBand(entry) is not RectD b) continue;
            AddBadge(line, b.CenterY);
            // Plus de « ⊕ » de ligne dans la marge (demande des clients) : ajouter des lignes passe par le clic droit sur la
            // ligne ou le bouton « Ligne » ; il ne reste que le « + » de la case de lot.
            if (!active || (entry.Table.LotsOff && !Lots.ItemTable(entry.Table))) continue; // tableau d'objets sans lots : « + » quand même
            bool has = Lots.HasCell(line);
            var row = entry.Table.Rows.FirstOrDefault(r => r.Lines.Contains(line));
            if (!has && !Lots.CanAdd(line, row)) continue;
            // Ligne ajoutée ou page ajoutée : « + » bien visible (comme le « + » des lignes à droite), même sur une ligne vide.
            bool strong = !has && (_view.Page.Added != null || !string.IsNullOrEmpty(row?.Inserted));
            double h = Math.Max(26, Math.Min(40, b.Height + 6));
            var button = new Button
            {
                Width = 42, Height = h, Padding = new Thickness(0), MinWidth = 0, MinHeight = 0,
                CornerRadius = new CornerRadius(10),
                Background = has ? TrashFill : strong ? new SolidColorBrush(Colors.White) : Clear,
                BorderBrush = has ? Clear : strong ? Accent : AddInk, BorderThickness = new Thickness(has ? 0 : strong ? 1.5 : 1),
                Content = new FontIcon { Glyph = has ? "" : "", FontSize = 16, Foreground = has ? TrashInk : strong ? Accent : AddInk },
            };
            ToolTipService.SetToolTip(button, has ? "Pas un objet : retirer cette case" : "Ajouter une case de lot sur cette ligne");
            AutomationProperties.SetName(button, has ? "Retirer la case de lot" : "Ajouter une case de lot");
            Canvas.SetLeft(button, GutterWidth - 6 - 42);
            Canvas.SetTop(button, b.CenterY - h / 2);
            var target = line;
            button.Click += (_, _) => { if (has) LotRemoved?.Invoke(this, target); else LotAdded?.Invoke(this, target); };
            _gutter.Children.Add(button);
            // Cliquer dans la colonne des lots vide, à la hauteur de la ligne : la case apparaît et on tape le numéro.
            if (!has && lotW >= 12)
            {
                var zone = new Button
                {
                    Width = lotW - 4, Height = h, Padding = new Thickness(0), MinWidth = 0, MinHeight = 0, CornerRadius = new CornerRadius(4),
                    Background = new SolidColorBrush(Colors.Transparent), BorderThickness = new Thickness(0),
                };
                ToolTipService.SetToolTip(zone, "Ajouter une case de lot ici (puis taper le numéro)");
                Canvas.SetLeft(zone, Lots.TableLeft(entry.Table) - lotW + 2);
                Canvas.SetTop(zone, b.CenterY - h / 2);
                zone.Click += (_, _) => LotAdded?.Invoke(this, target);
                _zoneLayer.Children.Add(zone);
            }
        }
        DrawGrips();
    }

    /// <summary>
    /// Petit « + » dans la marge de gauche, sur la 1re ligne de chaque rangée (pas l'en-tête) : le menu de la ligne, avec
    /// « Ajouter une ligne vide en dessous / au-dessus » et « Ajouter des lignes… (1, 5, 10, 50, 100…) ».
    /// </summary>
    [System.Diagnostics.CodeAnalysis.SuppressMessage("CodeQuality", "IDE0051", Justification = "gardé pour un retour éventuel")]
    private void AddLinesButton(Arrangement.ViewLine entry, RectD b)
    {
        if (MoveMode || entry.Line.Kind == LineKind.EnTete || entry.Line.Deleted) return;
        var row = entry.Table.Rows.FirstOrDefault(r => r.Lines.Contains(entry.Line));
        if (row is null || row.Lines.FirstOrDefault(l => !l.Deleted && l.Cells.Count > 0) != entry.Line) return;
        var plus = new Button
        {
            Width = 26, Height = 26, Padding = new Thickness(0), MinWidth = 0, MinHeight = 0, CornerRadius = new CornerRadius(13),
            Background = Clear, BorderBrush = Accent, BorderThickness = new Thickness(1), Opacity = 0.7,
            Content = new FontIcon { Glyph = "\uE710", FontSize = 12, Foreground = Accent },
        };
        ToolTipService.SetToolTip(plus, "Ajouter des lignes ici (une, ou 5, 10, 50, 100…), séparer, case de lot…");
        Canvas.SetLeft(plus, 32);
        Canvas.SetTop(plus, b.CenterY - 13);
        var f = entry.Line.Cells[0];
        plus.Click += (_, _) => ShowLineCommands(f, plus);
        _gutter.Children.Add(plus);
    }

    private void AddBadge(PrintedLine line, double centerY)
    {
        if (line.Kind == LineKind.Article) return;
        var (letter, color) = line.Kind switch
        {
            LineKind.Titre => ("T", ColorHelper.FromArgb(255, 0, 103, 192)),
            LineKind.Total => ("Σ", ColorHelper.FromArgb(255, 16, 124, 16)),
            LineKind.EnTete => ("E", ColorHelper.FromArgb(255, 96, 96, 96)),
            _ => ("×", ColorHelper.FromArgb(255, 180, 40, 40)),
        };
        var badge = new Border
        {
            Width = 24, Height = 24, CornerRadius = new CornerRadius(12),
            Background = new SolidColorBrush(color),
            Child = new TextBlock
            {
                Text = letter, FontSize = 14, FontWeight = FontWeights.Bold, Foreground = Paper,
                HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
            },
        };
        Canvas.SetLeft(badge, 4);
        Canvas.SetTop(badge, centerY - 12);
        _gutter.Children.Add(badge);
    }

    // ---------- Déplacer une rangée (poignée ⋮⋮ juste à gauche de la poubelle) ----------

    /// <summary>Mode Modifier : une poignée ↕ sur chaque espace vide d'une rangée ; la tirer réduit ou agrandit l'écart.</summary>
    private void DrawGapHandles()
    {
        _gapLayer.Children.Clear();
        if (!MoveMode) return;
        var seen = new HashSet<Row>();
        foreach (var entry in _view.Lines)
        {
            if (entry.CarriedOnly || (entry.Moved && entry.Unit is { Whole: false })) continue;
            var row = entry.Table.Rows.FirstOrDefault(r => r.Lines.Contains(entry.Line));
            if (row is null || !seen.Add(row)) continue;
            double x = Lots.TableLeft(entry.Table) + 36;
            foreach (var g in Rows.RowGaps(entry.Page, entry.Line))
            {
                // Seulement les vrais espaces vides (ou ceux déjà réglés) : pas une poignée sur chaque interligne normal.
                if (g.H <= g.Normal + 8 && !entry.Page.Inserts.Any(b => b.Gap == g.Key)) continue;
                double top = g.Y0 + entry.Dy;
                // Même taille à l'écran quel que soit le zoom (comme les boutons de la page ajoutée).
                double hh = 22 * _uiScale, hw = 30 * _uiScale;
                var handle = new Border
                {
                    Width = hw, Height = hh, CornerRadius = new CornerRadius(6 * _uiScale), Background = GripFill,
                    BorderBrush = GripBorder, BorderThickness = new Thickness(1),
                    Child = new TextBlock { Text = "↕", FontSize = 14 * _uiScale, FontWeight = FontWeights.SemiBold, Foreground = GripInk, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center },
                };
                AutomationProperties.SetName(handle, "Espace vide");
                ToolTipService.SetToolTip(handle, $"Espace vide ({g.H} px) : tirer vers le haut pour le réduire, vers le bas pour l'agrandir");
                Canvas.SetLeft(handle, x);
                Canvas.SetTop(handle, top + g.H / 2.0 - hh / 2);
                var ghost = new Rectangle { Fill = new SolidColorBrush(ColorHelper.FromArgb(30, 0, 103, 192)), Stroke = Accent, StrokeThickness = 2, StrokeDashArray = [3, 2], Visibility = Visibility.Collapsed, IsHitTestVisible = false };
                double right = entry.Table.ColumnXs.Count > 0 ? entry.Table.ColumnXs[^1] : _view.Width;
                ghost.Width = Math.Max(1, right - Lots.TableLeft(entry.Table));
                Canvas.SetLeft(ghost, Lots.TableLeft(entry.Table));
                Canvas.SetTop(ghost, top);
                bool down = false;
                double y0 = 0;
                int want = g.H;
                var gap = g;
                var page = entry.Page;
                handle.PointerPressed += (_, e) => { Trace($"espace ↕ appui {gap.Key} h={gap.H}"); down = true; y0 = e.GetCurrentPoint(Root).Position.Y; want = gap.H; handle.CapturePointer(e.Pointer); ghost.Height = gap.H; ghost.Visibility = Visibility.Visible; e.Handled = true; };
                handle.PointerMoved += (_, e) =>
                {
                    if (!down) return;
                    want = Math.Max(gap.Min, (int)Math.Floor(gap.H + e.GetCurrentPoint(Root).Position.Y - y0 + 0.5));
                    ghost.Height = want;
                    e.Handled = true;
                };
                void End(bool ok)
                {
                    if (!down) return;
                    down = false;
                    ghost.Visibility = Visibility.Collapsed;
                    Trace($"espace ↕ fin ok={ok} voulu={want} (était {gap.H})");
                    if (ok && want != gap.H) GapChanged?.Invoke(this, page, gap.Line, gap.Key, want);
                }
                handle.PointerReleased += (_, e) => { End(true); handle.ReleasePointerCapture(e.Pointer); e.Handled = true; };
                handle.PointerCanceled += (_, _) => End(false);
                handle.PointerCaptureLost += (_, _) => End(true);
                _gapLayer.Children.Add(ghost);
                _gapLayer.Children.Add(handle);
            }
        }
    }

    private void DrawGrips()
    {
        DrawGapHandles();
        if (!MoveMode) return;
        foreach (var vt in _view.Tables)
        {
            // Lots 0 recollés ici (fin de partie ou endroit choisi) : leur poignée les replace où on veut dans ce tableau.
            foreach (var u in vt.Units ?? [])
                AddGrip(vt, new Arrangement.Strip(-1, u.Top, u.Bottom), null, (u.Top + u.Bottom) / 2, Math.Max(24, Math.Min(40, u.Bottom - u.Top - 4)),
                    u.Unit.Kind == "zero" ? "Lot 0 : glisser pour le placer ailleurs dans ce tableau"
                    : u.Unit.Kind == "sort" ? $"Lot {u.Unit.Object.Lot} rangé par numéro : glisser pour le poser ailleurs à la main"
                    : $"Lot {u.Unit.Object.Lot} déplacé : glisser pour le poser ailleurs dans ce tableau", u.Unit);
            if (vt.Strips.Count < 2) continue;
            foreach (var strip in vt.Strips)
            {
                var row = vt.Table.Rows[strip.R];
                if (row.Lines.Count == 0 || row.Lines.All(l => l.Kind == LineKind.EnTete) || row.Lines.Any(RetoucheInventaire.Core.Analysis.LineClassifier.LooksLikeTotal)) continue; // ni en-tête ni total
                if (row.Lines.All(l => l.Cells.All(c => string.IsNullOrWhiteSpace(c.Text)))) continue;
                // Bloc de plusieurs lignes : la poignée de la 1re ligne déplace le bloc, celle de chaque autre ligne déplace cette ligne seule.
                var bands = row.Lines.Where(l => !l.Deleted && l.Cells.Any(c => !string.IsNullOrWhiteSpace(c.Text)))
                    .Select(l => (Line: l, Entry: _view.Lines.FirstOrDefault(x => x.Line == l && !x.CarriedOnly)))
                    .Where(x => x.Entry != null).Select(x => (x.Line, Band: LineBand(x.Entry!)))
                    .Where(x => x.Band is RectD b && b.CenterY > strip.Top && b.CenterY < strip.Bottom)
                    .Select(x => (x.Line, Band: x.Band!.Value)).ToList();
                bool block = bands.Count > 1;
                double h = block ? Math.Max(24, Math.Min(36, bands[0].Band.Height + 6)) : Math.Max(24, Math.Min(40, strip.Bottom - strip.Top - 4));
                double cy = block ? bands[0].Band.CenterY : (strip.Top + strip.Bottom) / 2;
                AddGrip(vt, strip, null, cy, h, block ? "Glisser pour déplacer le bloc" : "Glisser pour déplacer la rangée");
                foreach (var (line, band) in bands.Skip(1))
                    AddGrip(vt, strip with { Top = Math.Max(strip.Top, band.Top - 4), Bottom = Math.Min(strip.Bottom, band.Bottom + 4) }, line,
                        band.CenterY, Math.Max(24, Math.Min(36, band.Height + 6)), "Glisser pour déplacer cette ligne seule (elle devient une rangée)");
            }
        }
    }

    private static readonly SolidColorBrush UnitGripFill = new(ColorHelper.FromArgb(255, 255, 240, 224));
    private static readonly SolidColorBrush UnitGripInk = new(ColorHelper.FromArgb(255, 200, 110, 20));

    private void AddGrip(Arrangement.ViewTable vt, Arrangement.Strip strip, PrintedLine? line, double centerY, double h, string tip, Arrangement.Unit? unit = null)
    {
        var grip = new Border
        {
            // Mode « Modifier » : la poubelle est masquée, la poignée prend sa place, plus large (facile à prendre au doigt).
            Width = line is null ? 72 : 56, Height = h, CornerRadius = new CornerRadius(8), Background = line is null ? GripFill : Paper,
            BorderBrush = GripBorder, BorderThickness = new Thickness(1),
            Child = new FontIcon { Glyph = "", FontSize = line is null ? 20 : 17, Foreground = GripInk },
        };
        ToolTipService.SetToolTip(grip, tip);
        AutomationProperties.SetName(grip, unit != null ? "Déplacer la ligne rangée" : line != null ? "Déplacer la ligne" : "Déplacer la rangée");
        if (unit != null) { grip.Background = UnitGripFill; ((FontIcon)grip.Child).Foreground = UnitGripInk; }
        Canvas.SetLeft(grip, GutterWidth - 6 - (line is null ? 72 : 56));
        Canvas.SetTop(grip, centerY - h / 2);
        InitDrag(grip, vt, strip, line, unit);
        _gutter.Children.Add(grip);
    }

    /// <summary>Glisser une poignée : rangée entière, ou une ligne seule (<paramref name="line"/>) qui devient une rangée à l'endroit choisi.</summary>
    private void InitDrag(Border grip, Arrangement.ViewTable vt, Arrangement.Strip strip, PrintedLine? line = null, Arrangement.Unit? unit = null)
    {
        int? before = null;
        bool dragging = false, moved = false;
        grip.PointerPressed += (_, e) =>
        {
            dragging = true;
            moved = false;
            grip.CapturePointer(e.Pointer);
            _ghost.Width = _view.Width;
            _ghost.Height = Math.Max(4, strip.Bottom - strip.Top);
            Canvas.SetLeft(_ghost, 0);
            Canvas.SetTop(_ghost, strip.Top);
            _ghost.Visibility = Visibility.Visible;
            _dropLine.Width = _view.Width;
            e.Handled = true;
        };
        grip.PointerMoved += (_, e) =>
        {
            if (!dragging) return;
            double y = e.GetCurrentPoint(Root).Position.Y;
            moved = true;
            Canvas.SetTop(_ghost, y - (strip.Bottom - strip.Top) / 2);
            // Point d'insertion : avant la première rangée dont le milieu est sous le doigt.
            int i = vt.Strips.FindIndex(s => y < (s.Top + s.Bottom) / 2);
            // Jamais au-dessus de l'en-tête du tableau (« Exploitation / Réalisation »).
            int first = vt.Strips.FindIndex(s => !(s.R < vt.Table.Rows.Count && vt.Table.Rows[s.R].Lines.Count > 0 && vt.Table.Rows[s.R].Lines.All(l => l.Kind == LineKind.EnTete)));
            if (i >= 0 && first > 0 && i < first) i = first;
            before = i < 0 ? null : vt.Strips[i].R;
            double at = i < 0 ? vt.Strips[^1].Bottom : vt.Strips[i].Top;
            Canvas.SetTop(_dropLine, at - 2);
            _dropLine.Visibility = Visibility.Visible;
            e.Handled = true;
        };
        void End(bool ok)
        {
            if (!dragging) return;
            dragging = false;
            _ghost.Visibility = _dropLine.Visibility = Visibility.Collapsed;
            if (!ok || !moved) return;
            if (unit != null) { UnitMoved?.Invoke(this, vt.Table, unit, before); return; }
            if (line != null) { LineMoved?.Invoke(this, vt.Table, line, before); return; }
            if (before == strip.R) return;
            int k = vt.Strips.FindIndex(s => s.R == strip.R);
            if (k + 1 < vt.Strips.Count && before == vt.Strips[k + 1].R) return; // même place
            if (k == vt.Strips.Count - 1 && before is null) return;
            RowMoved?.Invoke(this, vt.Table, strip.R, before);
        }
        grip.PointerReleased += (_, e) => { End(true); grip.ReleasePointerCapture(e.Pointer); e.Handled = true; };
        grip.PointerCanceled += (_, _) => End(false);
        grip.PointerCaptureLost += (_, _) => End(false);
    }

    // ---------- Champs ----------

    private void AddField(Field f, Arrangement.ViewCell cell)
    {
        var line = _place[f].Entry.Line;
        bool multi = TextWrap.IsMultiline(f);
        var tb = new TextBox
        {
            Style = (Style)Application.Current.Resources["FieldBox"],
            TextAlignment = f.Align switch { TextAlign.Right => TextAlignment.Right, TextAlign.Center => TextAlignment.Center, _ => TextAlignment.Left },
            FontWeight = TextPlacement.IsBold(line) ? FontWeights.Bold : FontWeights.Normal,
        };
        if (multi)
        {
            // Désignation : passe à la ligne, même taille d'écriture ; Entrée = nouvelle ligne dans la case.
            tb.TextWrapping = TextWrapping.Wrap;
            tb.AcceptsReturn = true;
            // Correcteur de Windows (fautes soulignées, propositions), sans correction automatique.
            tb.IsSpellCheckEnabled = true;
            tb.Language = "fr-FR";
        }
        // Texte posé APRÈS « Entrée = nouvelle ligne » : une zone sur une seule ligne garde seulement la 1re ligne du texte
        // (c'est ce qui effaçait le texte tapé sur plusieurs lignes quand la page était redessinée, ex. après « + »).
        tb.Text = ToBox(f.Text);
        if (f.Column > 0 && (f.OriginalText.Length == 0 || f.OriginalText.Any(char.IsDigit)))
        {
            // Clavier tactile numérique pour les colonnes de valeurs (les lettres restent accessibles).
            var scope = new InputScope();
            scope.Names.Add(new InputScopeName(InputScopeNameValue.Number));
            tb.InputScope = scope;
        }
        _boxes[f] = tb;
        // Robot d'essai : chaque case se retrouve (colonne, ligne ajoutée ou non).
        AutomationProperties.SetAutomationId(tb, "cell-" + f.Id);
        AutomationProperties.SetName(tb, $"col{f.Column}" + (Rows.AddedRowOf(_place[f].Entry.Page, line) != null ? " ajoutee" : ""));
        Layout(tb, f);
        if (multi) tb.Loaded += (_, _) => { if (_boxes.TryGetValue(f, out var cur) && cur == tb) Layout(tb, f); };
        ApplyVisual(tb, f, focused: false);

        tb.GotFocus += (_, _) => { ApplyVisual(tb, f, focused: true); ShowFrame(f); ShowLoupe(f); FieldFocused?.Invoke(this, f); };
        tb.LostFocus += (_, _) =>
        {
            ScrollToTop(tb);
            ApplyVisual(tb, f, focused: false);
            _focusFrame.Visibility = Visibility.Collapsed;
            _loupe.Visibility = Visibility.Collapsed;
        };
        tb.SelectionChanged += (_, _) => _selection = (f, tb.SelectionStart, tb.SelectionStart + tb.SelectionLength);
        tb.TextChanged += (_, _) =>
        {
            string text = FromBox(tb.Text);
            if (f.Text == text) return;
            BeforeEdit?.Invoke(this, f);
            Strikes.Adjust(f, f.Text, text);
            f.Text = text;
            Layout(tb, f);
            ApplyVisual(tb, f, tb.FocusState != FocusState.Unfocused);
            Edited?.Invoke(this, f);
            RefreshStrikes();
        };
        if (!multi)
            tb.KeyDown += (_, e) =>
            {
                if (e.Key != VirtualKey.Enter) return;
                e.Handled = true;
                FocusNextInColumn(f);
            };
        // Clic droit ou appui long : menu de la case (Couper, Copier, Coller) avec, en tête, les actions « Ligne ».
        tb.ContextFlyout = _textMenu;
        tb.AddHandler(UIElement.PointerPressedEvent, new PointerEventHandler((_, e) =>
        {
            if (e.GetCurrentPoint(tb).Properties.IsRightButtonPressed) _rightPress = (f, Environment.TickCount64);
        }), handledEventsToo: true);
        _fieldLayer.Children.Add(tb);
    }

    /// <summary>
    /// Case à ouvrir pour un clic hors des cases : dans un tableau, une case de la même rangée (entre ses deux traits), la
    /// plus proche, même colonne d'abord ; rangée sans ligne : aucune. Hors tableau : la plus proche à moins de 60 px.
    /// </summary>
    private Field? NearestField(double x, double y)
    {
        Arrangement.Strip? strip = null;
        foreach (var vt in _view.Tables)
            if (vt.ColumnXs.Count > 1 && x >= vt.ColumnXs[0] - 120 && x <= vt.ColumnXs[^1] + 4)
                strip ??= vt.Strips.FirstOrDefault(s => y >= s.Top && y < s.Bottom);
        Field? best = null;
        double bestD = strip is null ? 60 : double.MaxValue;
        foreach (var (f, tb) in _boxes)
        {
            if (!_place.TryGetValue(f, out var pl)) continue;
            var box = pl.Cell.Box;
            if (strip is not null && (box.CenterY < strip.Top || box.CenterY >= strip.Bottom)) continue;
            double h = Math.Max(box.Height, double.IsNaN(tb.Height) ? 0 : tb.Height);
            double dx = Math.Max(0, Math.Max(box.X - x, x - (box.X + box.Width)));
            double dy = Math.Max(0, Math.Max(box.Y - y, y - (box.Y + h)));
            double d = dx * 3 + dy;
            if (d < bestD) { bestD = d; best = f; }
        }
        return best;
    }

    private static bool InsideTextBox(object? source)
    {
        for (var d = source as DependencyObject; d != null; d = VisualTreeHelper.GetParent(d))
            if (d is TextBox or ButtonBase) return true;
        return false;
    }

    private bool InTable(double x, double y) =>
        _view.Tables.Any(vt => vt.ColumnXs.Count > 1 && x >= vt.ColumnXs[0] && x <= vt.ColumnXs[^1] && vt.Strips.Any(s => y >= s.Top && y < s.Bottom));

    /// <summary>
    /// Clic sur une écriture du tableau (texte barré, manuscrit…) qui n'est sur aucune case : elle devient une ligne, tout
    /// de suite. Ce qui se voit se touche, toujours.
    /// </summary>
    private bool TryInkLine(double x, double y)
    {
        if (_image is null) return false;
        foreach (var vt in _view.Tables)
        {
            if (vt.ColumnXs.Count < 2 || x < vt.ColumnXs[0] || x > vt.ColumnXs[^1]) continue;
            var s = vt.Strips.FirstOrDefault(k => y >= k.Top && y < k.Bottom);
            if (s is null) continue;
            var c = InkLines.ClusterAt(_image, vt.ColumnXs, (int)Math.Floor(s.Top), (int)Math.Ceiling(s.Bottom), (int)y);
            if (c is null) return false;
            var (cTop, cBottom, inks) = c.Value;
            foreach (var pl in _place.Values)
            {
                var b = pl.Cell.Box;
                if (b.Right > vt.ColumnXs[0] && b.Left < vt.ColumnXs[^1] && Math.Min(cBottom, b.Bottom) - Math.Max(cTop, b.Top) >= 0.4 * (cBottom - cTop))
                    return false; // déjà une case : on l'ouvre
            }
            int? pTop = _unmapY(cTop), pBottom = _unmapY(cBottom);
            if (pTop is null || pBottom is null || pBottom <= pTop) return false;
            int dy = pTop.Value - cTop;
            Trace($"clic sur une écriture sans ligne ({x:0},{y:0}) → ligne {pTop}-{pBottom}");
            InkLineRequested?.Invoke(this, vt.Table, s.R, pTop.Value, pBottom.Value, inks.Select(k => k.IsEmpty ? k : k with { Y = k.Y + dy }).ToList());
            return true;
        }
        if (InTable(x, y)) return false;
        // Hors des tableaux : la ligne d'écriture sous le clic (bande coupée aux tableaux pour ne pas les prendre).
        double top = y - 60, bottom = y + 60;
        foreach (var vt in _view.Tables)
        {
            if (vt.Strips.Count == 0 || vt.ColumnXs.Count < 2) continue;
            double tTop = vt.Strips.Min(k => k.Top), tBottom = vt.Strips.Max(k => k.Bottom);
            if (tBottom <= y) top = Math.Max(top, tBottom + 2);
            else if (tTop > y) bottom = Math.Min(bottom, tTop - 2);
        }
        var near = new List<double> { Math.Max(0, x - 900), Math.Min(_view.Width, x + 900) };
        var cl = InkLines.ClusterAt(_image, near, (int)Math.Floor(top), (int)Math.Ceiling(bottom), (int)y);
        if (cl is null || cl.Value.Inks.Count == 0 || cl.Value.Inks[0].IsEmpty) return false;
        var ink = cl.Value.Inks[0];
        foreach (var pl in _place.Values)
        {
            var b = pl.Cell.Box;
            if (b.Right > ink.Left && b.Left < ink.Right && Math.Min(ink.Bottom, b.Bottom) - Math.Max(ink.Top, b.Top) >= 0.4 * ink.Height)
                return false;
        }
        int? lTop = _unmapY((int)Math.Floor(ink.Top)), lBottom = _unmapY((int)Math.Ceiling(ink.Bottom));
        if (lTop is null || lBottom is null || lBottom <= lTop) return false;
        Trace($"clic sur une écriture hors tableau ({x:0},{y:0}) → ligne libre {lTop}-{lBottom}");
        LooseInkRequested?.Invoke(this, RectD.FromEdges(ink.Left, lTop.Value, ink.Right, lBottom.Value));
        return true;
    }

    private void OnPagePressed(object sender, PointerRoutedEventArgs e)
    {
        if (MoveMode || _inputLayer.IsHitTestVisible || InsideTextBox(e.OriginalSource)) return;
        var pt = e.GetCurrentPoint(Root);
        if (!pt.Properties.IsLeftButtonPressed) return;
        if (TryInkLine(pt.Position.X, pt.Position.Y)) { e.Handled = true; return; }
        var f = NearestField(pt.Position.X, pt.Position.Y);
        if (f is null || !_boxes.TryGetValue(f, out var tb)) return;
        Trace($"clic hors case ({pt.Position.X:0},{pt.Position.Y:0}) → case {f.Id}");
        e.Handled = true;
        tb.Focus(FocusState.Pointer);
        tb.SelectionStart = tb.Text.Length;
    }

    private void OnPageRightTapped(object sender, RightTappedRoutedEventArgs e)
    {
        if (e.Handled || MoveMode || _inputLayer.IsHitTestVisible || InsideTextBox(e.OriginalSource)) return;
        var p = e.GetPosition(Root);
        var f = NearestField(p.X, p.Y);
        if (f is null || !_place.TryGetValue(f, out var pl) || pl.Entry.Line.Cells.Count == 0) return;
        e.Handled = true;
        ShowLineCommands(pl.Entry.Line.Cells[0], Root, p);
    }

    /// <summary>Ouverture du menu d'une case : les actions « Ligne » sont mises à jour pour cette case.</summary>
    private void OnTextMenuOpening(object? sender, object e)
    {
        if (sender is not CommandBarFlyout menu) return;
        foreach (var old in menu.SecondaryCommands.Where(c => (c as FrameworkElement)?.Tag as string == LineTag).ToList())
            menu.SecondaryCommands.Remove(old);
        Field? f = _boxes.FirstOrDefault(kv => ReferenceEquals(kv.Value, menu.Target)).Key;
        if (_rightPress is { } press && Environment.TickCount64 - press.At < 1500) f = press.Field;
        _rightPress = null;
        if (f is null || LineCommands is null) return;
        int at = 0;
        foreach (var c in LineCommands(f))
        {
            var button = new AppBarButton { Label = c.Label, Icon = new FontIcon { Glyph = c.Glyph }, Tag = LineTag };
            if (c.Danger) button.Foreground = TrashInk;
            ToolTipService.SetToolTip(button, c.Hint);
            button.Click += (_, _) => { menu.Hide(); c.Run(); };
            menu.SecondaryCommands.Insert(at++, button);
        }
        if (at > 0) menu.SecondaryCommands.Insert(at, new AppBarSeparator { Tag = LineTag });
    }

    /// <summary>Repère bref sur une ligne (rangée ajoutée ou séparée).</summary>
    public void FlashLine(PrintedLine line)
    {
        var entry = _view.Lines.FirstOrDefault(e => e.Line == line);
        if (entry is null || entry.Cells.Count == 0) return;
        var box = entry.Cells.Aggregate(RectD.Empty, (r, c) => r.Union(c.Box));
        var mark = new Rectangle
        {
            Width = box.Width + 6, Height = box.Height + 6, RadiusX = 4, RadiusY = 4, Stroke = Accent, StrokeThickness = 3,
            Fill = new SolidColorBrush(ColorHelper.FromArgb(40, 10, 102, 194)),
        };
        Canvas.SetLeft(mark, box.X - 3);
        Canvas.SetTop(mark, box.Y - 3);
        _overlayLayer.Children.Add(mark);
        var timer = _overlayLayer.DispatcherQueue.CreateTimer();
        timer.Interval = TimeSpan.FromMilliseconds(1800);
        timer.IsRepeating = false;
        timer.Tick += (_, _) => _overlayLayer.Children.Remove(mark);
        timer.Start();
    }

    /// <summary>Retours à la ligne : « \n » dans le projet (comme sur iPhone/iPad), « \r » dans les champs Windows.</summary>
    private static string ToBox(string s) => s.Replace("\r\n", "\n").Replace('\n', '\r');
    private static string FromBox(string s) => s.Replace("\r\n", "\n").Replace('\r', '\n');

    /// <summary>
    /// Taille de police de référence : celle qui redonne la largeur du texte imprimé
    /// (plus fiable que la hauteur des boîtes OCR), bornée autour de l'estimation du cœur.
    /// </summary>
    private static double BaseFontSize(Field f, double boxHeight, bool bold)
    {
        double size = f.FontSize;
        if (!f.Ink.IsEmpty && f.OriginalText.Length > 0)
        {
            double w100 = Measure(f.OriginalText, 100, bold);
            if (w100 > 0) size = Math.Clamp(100 * f.Ink.Width / w100, 0.7 * f.FontSize, 1.3 * f.FontSize);
        }
        return Math.Max(5, Math.Min(size, boxHeight / LineHeightRatio));
    }

    /// <summary>
    /// Mise en page du texte d'une case (en pixels de la page d'origine) : désignation à la taille de l'imprimé sur
    /// plusieurs lignes, valeurs sur une ligne réduites si besoin ; 1re ligne à la hauteur du texte d'origine.
    /// </summary>
    public static (double Size, List<string> Lines, double Top) TextLayout(PrintedLine line, Field f, string text)
    {
        bool bold = TextPlacement.IsBold(line);
        return TextPlacement.Layout(line, f, text, BaseFontSize(f, PageLayout.BaseBox(line, f).Height, bold), (s, z) => Measure(s, z, bold));
    }

    /// <summary>Hauteur à ajouter sous la ligne pour que le texte de toutes ses cases tienne.</summary>
    public static int LineExtra(PrintedLine line)
    {
        int extra = 0;
        foreach (var f in line.Cells.Where(c => TextWrap.IsMultiline(c) && !c.Locked))
        {
            var t = TextLayout(line, f, f.Text);
            // La zone de saisie de Windows coupe les lignes un peu plus tôt que la mesure (bords, marges) et ses lignes sont un
            // peu plus hautes : sur un long texte, la dernière ligne dépassait sur la rangée suivante. Mesure sur une largeur un
            // peu plus étroite, et une ligne de marge par tranche de 20 lignes.
            bool bold = TextPlacement.IsBold(line);
            int n = Math.Max(t.Lines.Count, TextWrap.Wrap(f.Text, Math.Max(4, f.WrapWidth - f.Indent - 3 - 8), s => Measure(s, t.Size, bold)).Count);
            if (n > 1) n += (n + 9) / 20;
            extra = Math.Max(extra, PageLayout.ExtraFor(line, f, n, t.Size));
        }
        return Math.Max(extra, PageLayout.TallExtra(line)); // « Ligne plus haute » (page ajoutée)
    }

    private void Layout(TextBox tb, Field f)
    {
        var (cell, entry) = _place[f];
        var (size, lines, top) = TextLayout(entry.Line, f, FromBox(tb.Text));
        var box = cell.Box;
        tb.FontSize = size;
        Canvas.SetLeft(tb, box.X);
        Canvas.SetTop(tb, box.Y);
        // Désignation d'un tableau à lots : repliée comme dans la colonne la plus étroite où elle peut être rangée (même coupure
        // de lignes qu'à l'export et sur toutes les pages).
        tb.Width = Math.Max(1, TextWrap.IsMultiline(f) ? Math.Min(box.Width, f.WrapWidth) : box.Width);
        double pad = Math.Max(0, top + cell.Dy - box.Y);
        // Texte sur plusieurs lignes (Entrée) : la case montre tout son texte tout de suite, même avant que la rangée
        // ait fini de grandir (sinon la zone de saisie défile et la 1re ligne semble effacée).
        double needed = TextWrap.IsMultiline(f) ? pad + lines.Count * size * LineHeightRatio + 4 : 0;
        double left = Math.Max(0, f.Box.X + cell.Dx + f.Indent - box.X);
        double right = Math.Max(0, box.Right - (f.Box.Right + cell.Dx - f.Indent));
        tb.Padding = f.Align switch
        {
            TextAlign.Right => new Thickness(0, pad, right, 0),
            TextAlign.Center => new Thickness(0, pad, 0, 0),
            _ => new Thickness(left, pad, TextWrap.IsMultiline(f) ? 3 : 0, 0),
        };
        // Hauteur réelle du texte dans la zone de saisie (lignes vides comprises) : jamais de dernière ligne cachée,
        // même si la hauteur de ligne de Windows diffère un peu de la règle commune.
        if (TextWrap.IsMultiline(f) && tb.IsLoaded)
        {
            tb.Height = double.NaN;
            tb.Measure(new Windows.Foundation.Size(tb.Width, double.PositiveInfinity));
            needed = Math.Max(needed, tb.DesiredSize.Height);
        }
        tb.Height = Math.Max(1, Math.Max(box.Height, needed));
    }

    /// <summary>Zone de saisie revenue en haut de son texte (elle a pu défiler pendant la frappe).</summary>
    private static void ScrollToTop(TextBox tb)
    {
        static ScrollViewer? Find(DependencyObject d)
        {
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(d); i++)
            {
                var c = VisualTreeHelper.GetChild(d, i);
                if (c is ScrollViewer sv) return sv;
                if (Find(c) is { } found) return found;
            }
            return null;
        }
        Find(tb)?.ChangeView(null, 0, null, true);
    }

    private static double Measure(string s, double size, bool bold)
    {
        Meter.FontSize = size;
        Meter.FontWeight = bold ? FontWeights.Bold : FontWeights.Normal;
        Meter.Text = s;
        Meter.Measure(new Size(double.PositiveInfinity, double.PositiveInfinity));
        return Meter.DesiredSize.Width;
    }

    /// <summary>
    /// Case non modifiée : totalement invisible (opacité 0, mais toujours touchable), on ne voit que l'original.
    /// Case modifiée ou en cours d'édition : fond du papier (ou trame grise de la rangée) qui masque l'original.
    /// </summary>
    private void ApplyVisual(TextBox tb, Field f, bool focused)
    {
        bool onImage = _image != null;
        bool show = focused || f.IsModified || !onImage;
        tb.Opacity = show ? 1 : 0;
        tb.Background = onImage ? PaperOf(f) : Clear;
        DrawColors(f, tb, focused);
    }

    private Brush PaperOf(Field f)
    {
        if (_image is null) return Paper;
        if (_paper.TryGetValue(f, out var brush)) return brush;
        var (cell, entry) = _place[f];
        if (cell.Dx == 0 && ImageExporter.CleanPatch(_image, entry.Page, entry.Line, f, cell.Dy) is RectD patch)
        {
            // Fond tramé (total, en-tête) : le motif de la rangée répété, un aplat blanc se verrait.
            var tile = ImageExporter.TilePatch(_image, patch, (int)Math.Ceiling(cell.Box.Width), (int)Math.Ceiling(cell.Box.Height));
            brush = new ImageBrush { ImageSource = WinImaging.ToBitmap(tile), Stretch = Stretch.Fill };
        }
        else
        {
            var (r, g, b) = ImageExporter.PaperColor(_image, cell.Box);
            brush = new SolidColorBrush(ColorHelper.FromArgb(255, r, g, b));
        }
        _paper[f] = brush;
        return brush;
    }

    // ---------- Couleur et traits ----------

    /// <summary>Texte retapé avec des couleurs : écrit par-dessus la case (une zone de saisie ne sait écrire qu'en une couleur).</summary>
    public void RefreshColors()
    {
        foreach (var (f, tb) in _boxes) DrawColors(f, tb, tb.FocusState != FocusState.Unfocused);
    }

    private void DrawColors(Field f, TextBox tb, bool focused)
    {
        bool show = !focused && f.IsModified && f.Colors.Count > 0 && f.Text.Length > 0;
        tb.Foreground = show ? Clear : Ink;
        if (!show)
        {
            if (_colorTexts.Remove(f, out var old)) _colorLayer.Children.Remove(old);
            return;
        }
        if (!_colorTexts.TryGetValue(f, out var block))
        {
            block = new TextBlock { FontFamily = new FontFamily("Times New Roman"), IsHitTestVisible = false };
            _colorTexts[f] = block;
            _colorLayer.Children.Add(block);
        }
        block.Inlines.Clear();
        foreach (var (start, end, color) in Strikes.ColorRuns(f))
        {
            var (r, g, b) = Strikes.TextRgb(color);
            block.Inlines.Add(new Run { Text = f.Text[start..end].Replace('\n', '\r'), Foreground = new SolidColorBrush(ColorHelper.FromArgb(255, r, g, b)) });
        }
        block.FontSize = tb.FontSize;
        block.FontWeight = tb.FontWeight;
        block.TextAlignment = tb.TextAlignment;
        block.TextWrapping = TextWrap.IsMultiline(f) ? TextWrapping.Wrap : TextWrapping.NoWrap;
        block.LineHeight = LineHeightRatio * tb.FontSize;
        block.LineStackingStrategy = LineStackingStrategy.BlockLineHeight;
        block.Padding = tb.Padding;
        block.Width = tb.Width;
        block.Height = tb.Height;
        Canvas.SetLeft(block, Canvas.GetLeft(tb));
        Canvas.SetTop(block, Canvas.GetTop(tb));
    }

    /// <summary>Traits des morceaux barrés, posés par-dessus le texte (scan ou texte retapé).</summary>
    public void RefreshStrikes()
    {
        _strikeLayer.Children.Clear();
        foreach (var (f, (cell, entry)) in _place)
        {
            bool bold = TextPlacement.IsBold(entry.Line);
            double size = BaseFontSize(f, PageLayout.BaseBox(entry.Line, f).Height, bold);
            foreach (var g in TextPlacement.StrikeSegments(entry.Line, f, size, (s, z) => Measure(s, z, bold)))
            {
                var (r, gr, b) = TextPlacement.Rgb(g.Color);
                var bar = new Rectangle { Width = g.X1 - g.X0, Height = g.Thickness, Fill = new SolidColorBrush(ColorHelper.FromArgb(255, r, gr, b)) };
                Canvas.SetLeft(bar, g.X0 + cell.Dx);
                Canvas.SetTop(bar, g.Y + cell.Dy - g.Thickness / 2);
                _strikeLayer.Children.Add(bar);
            }
        }
    }

    // ---------- Loupe, cadre, case suivante ----------

    /// <summary>Pendant l'édition, l'original de la case est montré en loupe juste au-dessus.</summary>
    /// <summary>Loupe « Original » au-dessus de la case touchée (réglage Mise en page).</summary>
    public static bool LoupeEnabled { get; set; } = true;

    private void ShowLoupe(Field f)
    {
        if (_bitmap is null || !LoupeEnabled) return;
        var box = _place[f].Cell.Box;
        // Rien d'imprimé à montrer (ligne ajoutée, page ajoutée, case vide à l'origine) ou case très haute (texte long) :
        // pas de loupe. Sinon elle couvrait le tableau d'un grand rectangle blanc.
        var entry = _place[f].Entry;
        bool added = _view.Page.Added != null || entry.Line.Copy || entry.Table.Rows.Any(r => r.Inserted != null && r.Lines.Contains(entry.Line));
        if (added || string.IsNullOrWhiteSpace(f.OriginalText) || f.Ink.IsEmpty || box.Height > 160) { _loupe.Visibility = Visibility.Collapsed; return; }
        var b = RectD.FromEdges(Math.Max(0, box.Left - 4), Math.Max(0, box.Top - 2), Math.Min(_view.Width, box.Right + 4), Math.Min(_view.Height, box.Bottom + 2));
        var holder = new Canvas { Width = b.Width, Height = b.Height, Clip = new RectangleGeometry { Rect = new Rect(0, 0, b.Width, b.Height) } };
        var img = new Image { Source = _bitmap, Width = _view.Width, Height = _view.Height, Stretch = Stretch.Fill };
        Canvas.SetLeft(img, -b.X);
        Canvas.SetTop(img, -b.Y);
        holder.Children.Add(img);
        var stack = new StackPanel();
        stack.Children.Add(new TextBlock { Text = "Original", FontSize = 11, Foreground = Accent, Margin = new Thickness(4, 0, 0, 1) });
        stack.Children.Add(holder);
        _loupe.Child = stack;

        const double scale = 1.4;
        _loupe.RenderTransform = new ScaleTransform { ScaleX = scale, ScaleY = scale };
        double height = (b.Height + 20) * scale;
        double top = b.Top - height - 6;
        if (top < 0) top = b.Bottom + 6;
        Canvas.SetLeft(_loupe, Math.Max(0, Math.Min(b.Left, _view.Width - (b.Width + 4) * scale)));
        Canvas.SetTop(_loupe, top);
        _loupe.Visibility = Visibility.Visible;
    }

    private void ShowFrame(Field f)
    {
        // Pas de cadre de couleur autour de la case en saisie (demande des clients) : le curseur suffit.
        _focusFrame.Visibility = Visibility.Collapsed;
        return;
#pragma warning disable CS0162

        var box = _place[f].Cell.Box;
        _focusFrame.Width = box.Width + 4;
        _focusFrame.Height = box.Height + 4;
        Canvas.SetLeft(_focusFrame, box.X - 2);
        Canvas.SetTop(_focusFrame, box.Y - 2);
        _focusFrame.Visibility = Visibility.Visible;
#pragma warning restore CS0162
    }

    /// <summary>Entrée : passe à la case suivante de la même colonne (saisie d'une colonne de valeurs).</summary>
    private void FocusNextInColumn(Field f)
    {
        var column = _place.Where(p => p.Key.Column == f.Column && _boxes.ContainsKey(p.Key)).OrderBy(p => p.Value.Cell.Box.Y).Select(p => p.Key).ToList();
        int i = column.IndexOf(f);
        if (i >= 0 && i + 1 < column.Count) _boxes[column[i + 1]].Focus(FocusState.Programmatic);
    }

    /// <summary>Pages TXT/CSV/XLSX : le quadrillage du tableau, tel qu'affiché.</summary>
    private Canvas DrawGrid()
    {
        var c = new Canvas();
        foreach (var t in _view.Tables)
        {
            if (t.RowYs.Count == 0 || t.ColumnXs.Count == 0) continue;
            double top = t.RowYs[0], bottom = t.RowYs[^1], left = t.ColumnXs[0], right = t.ColumnXs[^1];
            foreach (var x in t.ColumnXs) c.Children.Add(new Line { X1 = x, X2 = x, Y1 = top, Y2 = bottom, Stroke = Ink, StrokeThickness = 1.5 });
            foreach (var y in t.RowYs) c.Children.Add(new Line { X1 = left, X2 = right, Y1 = y, Y2 = y, Stroke = Ink, StrokeThickness = 1.5 });
        }
        return c;
    }

    // ---------- Mode verrouillage : tracer une zone au doigt, toucher une zone pour la retirer ----------

    private void OnLockPressed(object sender, PointerRoutedEventArgs e)
    {
        _dragStart = e.GetCurrentPoint(_inputLayer).Position;
        _inputLayer.CapturePointer(e.Pointer);
        e.Handled = true;
    }

    private void OnLockMoved(object sender, PointerRoutedEventArgs e)
    {
        if (_dragStart is not Point a) return;
        var b = e.GetCurrentPoint(_inputLayer).Position;
        _rubber.Width = Math.Abs(b.X - a.X);
        _rubber.Height = Math.Abs(b.Y - a.Y);
        Canvas.SetLeft(_rubber, Math.Min(a.X, b.X));
        Canvas.SetTop(_rubber, Math.Min(a.Y, b.Y));
        _rubber.Visibility = Visibility.Visible;
    }

    private void OnLockReleased(object sender, PointerRoutedEventArgs e)
    {
        if (_dragStart is not Point a) return;
        _dragStart = null;
        _inputLayer.ReleasePointerCapture(e.Pointer);
        _rubber.Visibility = Visibility.Collapsed;

        var b = e.GetCurrentPoint(_inputLayer).Position;
        // Écran → page d'origine (des rangées ont pu bouger).
        int? y0 = _unmapY((int)Math.Round(Math.Min(a.Y, b.Y))), y1 = _unmapY((int)Math.Round(Math.Max(a.Y, b.Y)));
        if (y0 is null || y1 is null) return;
        var zone = RectD.FromEdges(Math.Min(a.X, b.X), y0.Value, Math.Max(a.X, b.X), y1.Value);
        bool changed;
        BeforeChange?.Invoke(this);
        if (zone.Width < 8 && zone.Height < 8)
            changed = PageEdits.RemoveLockZoneAt(Page, b.X, _unmapY((int)Math.Round(b.Y)) ?? -1);
        else
        {
            int before = Page.LockZones.Count;
            PageEdits.AddLockZone(Page, zone);
            changed = Page.LockZones.Count != before;
        }
        if (!changed) return;
        Refresh();
        LocksChanged?.Invoke(this);
    }
}

/// <summary>Fond de la page : son curseur se règle (texte dans les tableaux).</summary>
internal sealed class PageGrid : Grid
{
    public void SetCursor(Microsoft.UI.Input.InputSystemCursorShape shape)
    {
        if (ProtectedCursor is Microsoft.UI.Input.InputSystemCursor c && c.CursorShape == shape) return;
        ProtectedCursor = Microsoft.UI.Input.InputSystemCursor.Create(shape);
    }
}
