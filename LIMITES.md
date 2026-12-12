# Limites connues — étape 1

## Non vérifié ici (à faire en premier sur la Surface)

- **Compilation et affichage de l'interface WinUI 3** : écrits sans poste Windows. Le cœur est compilé et testé ; l'écran ne l'est pas encore. Le workflow GitHub Actions fourni compile l'exe sur un Windows de GitHub.
- **Qualité de Windows.Media.Ocr** : les tests utilisent Tesseract pour simuler l'OCR. Sur la tablette, les erreurs de lecture seront différentes (meilleures ou pires).
- **Ouverture dans Excel** : contrôlée par les tests (BOM UTF-8, tabulations, CRLF, nombres), pas dans Excel lui-même.

## Photos

- **Floues, bougées, basse résolution** : l'OCR se trompe (1 ↔ l, 5 ↔ S, 0 ↔ O) ou oublie des mots. Parade : toucher une case montre ce qui a été lu ; « Rétablir » remet le texte reconnu. Reprendre la photo si trop de cases sont fausses.
- **Ombres, éclairage inégal** : le seuil adaptatif les atténue. Une ombre qui coupe un filet peut faire perdre une rangée (deux rangées fusionnées).
- **Feuille courbée, pliée, pas à plat** : la perspective corrige un plan, pas une courbure ; des filets courbes peuvent ne pas être détectés.
- **Feuille claire sur fond clair** : les coins ne sont pas trouvés → « Recadrer » et placer les 4 poignées à la main.
- **Scan, PDF** : quand le papier touche les quatre bords de l'image, la page entière est gardée (sinon une grande case blanche d'un tableau qui touche les bords pouvait être prise pour la feuille : page 6 de « BEENDHI prisé »). Une photo de feuille posée sur un fond clair qui remplit toute l'image est donc aussi gardée entière : « Recadrer » si besoin.
- **Recadrer** relit le texte : chaque ligne relue reprend le numéro de lot et les corrections de la ligne d'avant **de même texte lu**. Une ligne lue différemment après recadrage perd les siens (à retaper) ; les lignes ajoutées sont perdues.
- **Reflets, flash** : zone illisible, à ressaisir à la main.

## Tableaux

- **Tableaux sans lignes** (ou filets très pâles) : repli sur des colonnes devinées d'après les grands espaces. L'alignement d'une ligne à l'autre n'est pas garanti, et le texte hors tableau n'est plus verrouillé d'office (verrouiller signatures et tampons à la main).
- **Cases fusionnées, séparateurs partiels** : un séparateur de colonne qui ne court pas sur au moins la moitié du tableau est ignoré.
- **Types de ligne devinés** : titre = ligne en majuscules suivie d'un article (« 1 … », « +/- 20 … ») ou finissant par « : » ; total = commence par « TOTAL ». « CARTONNAGE » n'est donc pas un titre (correct sur tes pages), mais un autre document peut tromper la règle : corriger d'un toucher (« Type de ligne »), le choix n'est jamais écrasé.
- **Texte hors tableau** (n° de page, signatures, tampons) : ni modifiable ni exporté, par choix.
- **Signature ou tampon posé dans une case** : à verrouiller à la main.

## Rendu à l'écran

- Le texte modifié est écrit en **Times New Roman**, taille calée sur la largeur du texte d'origine. Si le document utilise une autre police, la différence se voit.
- Le texte modifié est en noir, comme l'original : pour retrouver une correction, toucher la case (la barre du haut affiche le texte d'origine) ou ouvrir la liste des pages (« 3 / 10 ») qui indique le nombre de cases modifiées par page.
- **Gras** : le texte retapé est en gras sur les lignes de total et d'en-tête (c'est le cas sur tes documents), normal ailleurs. Un document qui met en gras d'autres lignes ne sera pas reproduit à l'identique.
- **Fond gris tramé** (totaux, en-têtes) : sous le texte retapé, un morceau propre de la même rangée est répété ; très proche de l'original, pas identique au pixel près.
- **Une page à la fois** : passer d'une page à l'autre recalcule l'image redressée (environ une seconde par page) ; seules les dernières pages vues restent en mémoire, ce qui permet de longs inventaires sur iPhone.

## Export JPEG

- L'image exportée est la photo d'origine : seules les cases modifiées changent (fond couleur papier + nouveau texte en noir). Les photos très grandes sont réduites à 4000 px de côté.
- Une case modifiée est réécrite en entier avec le texte du champ : si la reconnaissance avait mal lu un mot de cette ligne, le corriger aussi avant de valider (la loupe montre l'original).

## Numéros de lot

- Le trait entre le numéro et la désignation (trait gauche du tableau) est gardé tel qu'imprimé quand il est sur l'image, même un peu décalé (page légèrement de travers) ; là où il manque (rangée ajoutée, trait qui s'arrête), il est tracé avec l'épaisseur et la couleur des traits de la colonne.
- Un tableau d'objets sans lots peut recevoir une case sur une seule ligne (« + » ou « Ajouter une case de lot ici ») : les autres objets du tableau restent sans case jusqu'à ce qu'on les ajoute (« + ») ou qu'on coche le tableau dans Lots › Pages et tableaux.

- **Pages et tableaux** : seuls les tableaux cochés ont des lots ; « Synchroniser » ne numérote qu'eux. La proposition (tableaux d'objets) écarte les cadres à une colonne, les récapitulatifs (« I - … », « II - … ») et les tableaux sans objet ; elle se corrige d'un toucher. Le nom affiché d'un tableau est sa 1re ligne d'objet telle qu'elle a été lue.
- **Lignes illisibles** (bandes grisées des en-têtes et totaux lues comme du charabia) : pas d'objet sans montant lisible (chiffres ou « mémoire ») ni début d'objet (« 1 … », « +/- 20 … ») ni texte lisible. Une rangée d'en-tête ou de total n'a jamais d'objet. Une ligne réelle écartée à tort : « + ».

- **Un objet = la ligne d'article qui porte les valeurs** (ou la première ligne de la rangée) : les lignes de suite (« CD3+ +/- 14130 heures ») n'ont pas de numéro. Si une rangée imprimée contient en réalité deux objets, l'un des deux n'aura pas de numéro : corriger le type de ligne ou taper le numéro voulu.
- **La colonne tient dans la marge gauche** : le tableau n'est jamais déplacé. Marge étroite (photo recadrée au ras de la feuille, tableau près du bord) → colonne étroite et numéros réduits. Sous 8 pixels de marge, pas de colonne tracée.
- **Où est la colonne** : de l'en-tête au dernier objet de chaque tableau ; rien sur les totaux, le récapitulatif (« I - … », « II - … », TOTAL GENERAL) ni sous le dernier objet. Une ligne de récapitulatif est reconnue à son numéro romain suivi d'un tiret.
- **Fond des cases** : recopié depuis le morceau le plus clair de la même rangée (jamais du texte, même si la lecture ne l'a pas trouvé). Le hachuré est très proche de l'original mais pas identique au pixel près.
- **Traits** : tracés droits, de la couleur moyenne des filets du scan ; sur une photo de travers, ils suivent la même perspective que le reste (tracés sur la page redressée puis remis dans la photo).
- **Tableaux sans filets** : pas de colonne tracée, numéros seuls.
- **Rien ne se renumérote tout seul** : un numéro tapé, une case retirée ou ajoutée, une rangée déplacée ne changent aucun autre numéro. « Synchroniser automatiquement » (ou « Renuméroter tout ») le fait d'un coup, dans l'ordre affiché. Un numéro non numérique (« 12 bis ») est gardé tel quel.
- **Lot 0** : l'objet part **juste après la rangée du dernier lot numéroté** (pas forcément sur la dernière page : avant un récapitulatif ou des totaux qui suivent). Les rangées arrivées sont refaites aux colonnes du tableau d'arrivée (fond et filets de ce tableau, contenu de chaque case recopié et recalé sur sa colonne) : si les deux tableaux n'ont pas le même nombre de colonnes, tout est simplement décalé sur le bord gauche. Un objet sous un titre dans la même rangée part seul, avec les valeurs du titre ; le titre reste, sans valeurs. Les numéros des autres lots ne changent pas (« Synchroniser » pour renuméroter). Une page qui perd ou reçoit des rangées est exportée redressée (page droite), comme une page agrandie.
- **Afficher la page où arrivent les lots 0** demande de lire un morceau des pages d'où ils viennent : la première fois, un peu plus lent (gardé ensuite en mémoire).
- **Déplacer une rangée (⋮⋮)** : seulement dans son tableau (pas d'une page à l'autre). L'en-tête ne se déplace pas.
- **Fin de partie** : un lot 0 va avant la 1re ligne TOTAL qui le suit (reconnue même mal lue : « TOTAT », « TOTAE »…). Si la ligne TOTAL n'a pas du tout été lue, il va après le dernier lot du document : le replacer avec sa poignée (Modifier). La poignée orange le déplace dans le tableau affiché (pas d'une page à l'autre).
- **Tableau sans filets** : les lots 0 n'y bougent pas (seul le .txt les place après le dernier lot).
- **Page « Lots de fin »** : composée sur la dernière page à lots qui la précède (marge du haut, rangées refaites à son tableau, filet du bas, même hauteur) ; l'en-tête du tableau n'y est pas recopié. Elle se remplit jusqu'à la hauteur du tableau modèle, puis une autre page s'ajoute juste après. Créée et retirée automatiquement : on ne la recadre pas, on n'y verrouille rien, on n'y retire rien (retaper un numéro y suffit). Dans le .txt, ses lignes sont à sa place dans l'ordre des pages.
- **Supprimer cette ligne** emporte ses lignes de suite (texte sans montant) jusqu'au prochain objet ; une ligne supprimée seule dans sa rangée retire toute la rangée. Les numéros des autres lots ne changent pas (« Synchroniser » pour renuméroter). ↶ ou **Retirer… › Remettre les lignes supprimées** (page affichée) la remet.
- **Retour en arrière (↶)** sur Windows : 100 actions pendant la session ; le texte tapé dans une case compte pour une seule action jusqu'à ce qu'on change de case. Après avoir fermé l'app, ou pour revenir plus loin : **Projet › Revenir à un état précédent…** (voir « Sauvegarde d'urgence »). Sur iPhone/iPad : 30 actions, pendant la session.
- **Orthographe** : correcteur de l'appareil (iPhone/iPad, Windows), en français si le clavier est en français. Il n'est actif que dans la désignation.

## Lignes ajoutées (Ligne vide, Dupliquer, Séparer ici)

- **Ligne vide** : même hauteur que la ligne touchée (une ligne de texte), filets du tableau prolongés depuis cette rangée ; sa case de lot existe même vide. Pas au-dessus de l'en-tête.

- **Dupliquer** ajoute la copie **sous toute la rangée** de la ligne : si la rangée imprimée contient plusieurs lignes, la copie vient après la dernière. Seule la ligne touchée est copiée (pas ses lignes de suite).
- La copie reprend les **pixels** de la ligne (de l'interligne au-dessus à celui d'en dessous) : si la lecture avait mal découpé deux lignes collées, un bout de la ligne voisine peut apparaître en haut ou en bas de la copie. Retaper la case le masque.
- La **case de lot** de la copie est vide : la remplir à la main ou « Synchroniser » (les autres numéros ne changent pas tout seuls).
- Les **montants de la copie s'ajoutent** aux totaux (ils n'étaient pas dans le total imprimé) : en partageant un objet en deux (« 2 doseuses » → 1 + 1), corriger aussi le prix de l'original.
- **Séparer au-dessus** trace le filet au milieu de l'interligne au-dessus de la ligne, recopié du filet du haut de la rangée ; impossible sur la 1re ligne d'une rangée (rien à séparer) : utiliser **Séparer en dessous** (trait sous la ligne), impossible sur la dernière.
- **Synchroniser** ne renumérote plus rien : après une suite tapée à la main qui descend (30, 29…), la case vide suivante prend 30 (le numéro qui suit le lot précédent) même s'il existe déjà ; le message signale les doublons. « Renuméroter tout » refait tout dans l'ordre affiché.
- **Export PDF** : chaque page est l'image JPEG de la page (comme l'export JPEG), en largeur A4 ; le texte n'est pas sélectionnable dans le PDF (c'est une image, comme le scan d'origine).
- **Réduire la rangée** : l'espace en trop est mesuré par rapport aux marges habituelles des rangées d'une ligne du même tableau (au-dessus et en dessous du texte) ; il est enlevé s'il dépasse en tout une demi-ligne. Pas sur une ligne dupliquée ou une ligne vide ajoutée (déjà à la bonne hauteur), une rangée agrandie par du texte tapé, ni une rangée qui contient une ligne supprimée.
- **Déplacer une ligne d'un bloc** : elle devient une rangée à part (trait tracé au-dessus et, si des lignes la suivent, en dessous) ; ses lignes de suite ne partent pas avec elle (les déplacer aussi, ou déplacer le bloc entier par la poignée de sa 1re ligne).
- **En-tête sur fond tramé** : la trame peut être lue comme plusieurs filets serrés ; ils sont réunis en une rangée (à l'import et à l'ouverture d'un projet existant). Si l'en-tête avait été lu en morceaux, ses cases deviennent vides et modifiables (l'imprimé reste affiché) ; une case déjà corrigée n'est pas touchée.
- **Ligne TOTAL ajoutée** : additionne les articles et titres (pas les totaux, en-têtes, récapitulatifs, lignes supprimées ni autres lignes TOTAL ajoutées) ; « lignes au-dessus » = du début du tableau (ou du total précédent) jusqu'à elle, sur sa page. Elle ne compte pas dans les totaux imprimés.
- Le .txt garde une ligne par ligne : séparer ne change rien au .txt (sauf les numéros de lot) ; un titre avec valeurs séparé de son article garde ses valeurs sur sa propre ligne.
- Tableaux sans filets : ni copie ni séparation (il n'y a pas de rangées à tracer).
- **Séparer** est refusé quand le texte de deux lignes se chevauche sur l'image (fond tramé lu en plusieurs lignes) : le trait couperait les lettres.
- Une **ligne ajoutée** (vide ou dupliquée) depuis une rangée elle-même ajoutée reprend la hauteur et les filets de celle-ci ; son agrandissement (texte tapé) reste dans sa rangée et ne fait jamais grandir la rangée suivante.
- Le **style des traits** de la colonne des lots (épaisseur, couleur) est mesuré une fois par tableau et gardé dans le projet : les lignes ajoutées ne le font plus changer.
- **Action qui échoue** : sur Windows comme sur iPad, l'action est annulée en entier (le projet revient à l'état d'avant), un message le dit et on peut continuer ; sur Windows, le détail est noté dans `erreurs.log` (dossier des données de l'app) pour la correction.
- **Recadrer** une page relit le texte : ses lignes ajoutées sont perdues (comme les agrandissements).
- Une page avec des lignes ajoutées est exportée **redressée** (comme une page agrandie).

## Page ajoutée (« Ajouter une page ») et « Ajouter des lignes »

- **Page blanche** : seulement le 1er tableau d'objets du modèle (en-tête + une ligne) ; les tableaux en dessous ne sont pas repris (en-tête de l'étude au-dessus : gardé).
- **Ajouter des lignes** recopie la **rangée modèle** du tableau : une rangée d'une seule ligne, de hauteur médiane (pas l'en-tête, ni une rangée agrandie). La page garde sa taille en prenant le blanc du bas ; une marge de 2,5 % de la hauteur est gardée sous le dernier tableau, texte ou zone verrouillée. Quand la page est pleine, les lignes restantes partent sur une **page blanche juste après** (sur une page de l'inventaire, elles ne restent donc pas toutes à l'endroit choisi). Si la page ne peut pas servir de modèle (colonnes trop réduites), elle s'allonge.
- Les lignes ajoutées par « Ajouter des lignes » sur une page de l'inventaire reçoivent leur case de lot **quand on y écrit** (pas de numéro sur une ligne vide, même avec Synchroniser). Sur une **page ajoutée**, aucune case ne vient toute seule : seulement avec le « + » à gauche (même sur une ligne vide). Un numéro déjà tapé sur une page ajoutée d'une version précédente est gardé ; une case vide venue toute seule disparaît.
- Sur une page ajoutée, un titre écrit entre deux objets n'a pas la colonne des lots par défaut (« + » dans la colonne pour la tracer).
- **Ajouter une ligne** est possible sur toute ligne d'un tableau (vide, titre, total, en-tête : en dessous) ; quand la ligne ne peut pas servir de modèle (vide, total, en-tête), la ligne vide reprend la rangée modèle du tableau.

- L'image de la page ajoutée est celle du modèle (même photo ou même page de PDF, même cadrage) redessinée : dans les tableaux d'objets (au moins trois colonnes dont une large), papier propre et traits **retracés** à partir de l'imprimé (épaisseur et couleur prises sur le modèle) ; ailleurs l'imprimé est gardé (en-tête de l'étude, titres). Les traits retracés sont nets et réguliers : un trait irrégulier ou pointillé de l'imprimé devient régulier.
- Gardés tels qu'imprimés : les **rangées d'en-tête** (et les bandes tramées en haut du tableau). Si une colonne est coupée ou réunie, la case d'en-tête concernée est vidée et son texte est **retapé** (écriture de l'app).
- Effacés : le numéro de page (« 2/6 ») et tout ce qui est **sous le dernier tableau** (TOTAL GÉNÉRAL, pied de page). Les rangées tramées d'un total (lues comme plusieurs traits fins) deviennent une seule rangée vide. Une colonne lue en trop au bord du tableau (sans trait sur l'imprimé) est retirée.
- Les lignes de la page ajoutée sont celles du modèle (une rangée de plusieurs lignes garde ses lignes) : on écrit dans celle qu'on veut. « Réduire la rangée » n'existe pas sur une page ajoutée (rien d'imprimé à enlever) : la hauteur se règle avec **Ligne plus haute / moins haute**.
- **Recadrer** est désactivé sur une page ajoutée (elle n'a rien à relire). Un tableau encore vide (seulement son en-tête) n'apparaît pas dans le .txt.
- Une colonne se coupe en deux si elle fait au moins 72 pixels de page ; il reste toujours au moins deux colonnes.

## Cadres et place du numéro

- **Tableau ouvert en bas** (il continue page suivante sur l'imprimé) : un trait est tracé sous sa dernière rangée s'il manque sur plus de la moitié de la largeur (épaisseur et couleur des traits du tableau). Un tableau dont la dernière rangée a été mal lue (bas trop haut) aurait son trait au mauvais endroit.
- **Rangée déplacée, lot 0 parti** : le cadre de la colonne des lots est retracé à l'arrivée (haut, bas, gauche) et le trait laissé en haut d'une rangée sans cadre est effacé (seulement l'encre, dans la colonne).
- **Petite case** (« Ajouter une case de lot ici » sur une ligne d'une grande case, ou plusieurs cases dans la même rangée) : fermée au milieu des interlignes au-dessus et en dessous de la ligne ; une ligne écrite sur plusieurs lignes avec Entrée reste une seule ligne (la séparer d'abord : « Séparer ici »).
- **Place du numéro** (clic droit) : en haut (par défaut, à la hauteur de la 1re ligne), au milieu ou en bas de sa case ; proposé seulement quand la case est plus haute qu'une ligne.

## Texte sur plusieurs lignes

- Pendant la frappe (Entrée dans la désignation), la case s'agrandit tout de suite pour montrer tout son texte, avant même que la rangée et l'image aient fini de se redessiner ; en la quittant, elle revient en haut de son texte.

- Seule la **désignation** (1re colonne) passe à la ligne ; une valeur trop longue est encore réduite pour tenir sur une ligne.
- La rangée s'agrandit en insérant une bande sous la ligne modifiée : les filets verticaux du tableau y sont prolongés, le reste est mis à la couleur du papier. Une page agrandie ne se superpose plus à la photo d'origine : son JPEG est la page **redressée** (droite, recadrée), plus longue de la hauteur ajoutée.
- L'écran (champ de saisie) et l'export coupent les lignes avec la même règle ; un mot peut exceptionnellement passer à la ligne à un endroit légèrement différent.
- Recadrer une page relit le texte : les agrandissements de cette page sont perdus.

## Totaux

- **Calcul** : total = montant imprimé + écarts de sa rubrique (valeurs changées, lots 0 retirés). Une erreur de lecture sur une ligne qu'on ne touche pas ne fausse donc pas le total. Mais si l'on corrige une valeur que la lecture avait mal lue (« S 500 » au lieu de « 5 500 »), l'écart compté est celui entre les deux lectures : « S » est lu comme 5, « O » comme 0, « l » comme 1 pour limiter ce cas.
- **Rubrique d'un total** : de l'en-tête (ou du total précédent) jusqu'à lui, même sur plusieurs pages. « mémoire » compte pour 0.
- **Récapitulatif** (« II - STOCK  44 550 ») : relié à sa rubrique par le nom (« STOCK »), pas par le numéro romain (ils diffèrent parfois entre le récapitulatif et les pages). Si le nom a été mal lu, la ligne ne suit pas : la corriger, ou taper le montant.
- Un total tapé à la main ne bouge plus (le montant calculé s'affiche en haut) ; « Recalculer » le remet en automatique. « Rétablir » sur un total remet le montant imprimé et le garde.
- Le montant écrit utilise l'espace des milliers (« 198 310 ») ; le .txt l'écrit sans espace.

## Couleur du texte

- Sur l'écriture d'origine, l'encre du morceau choisi prend la couleur (le papier reste tel quel) : la position des lettres est estimée comme pour le trait (à une demi-lettre près).
- Pendant qu'on tape dans une case, son texte s'affiche en noir ; les couleurs réapparaissent en quittant la case.
- Le .txt ne garde pas les couleurs.

## Texte barré

- Sur un texte non retouché, le trait est posé sur l'écriture du scan : la position des lettres est estimée d'après la largeur de l'encre (police Times). Sur une police très différente, le trait peut commencer ou finir à une demi-lettre près.
- Le .txt ne peut pas montrer un texte barré : il garde le texte tel quel (choix demandé). Pour sortir un objet de l'inventaire, mettre son lot à 0.

## Export texte

- Le .txt reprend ce que la reconnaissance a lu : les lignes non touchées peuvent contenir ses erreurs (« march » pour « marches »).

- Une case qui commence par `=`, `-`, `+` ou `@` peut être lue comme une formule par Excel : l'export affiche un avertissement. Les « +/- » de tes pages ne forment pas une formule valide, Excel devrait les garder en texte — à confirmer au test.
- Double-clic sur le .txt : Windows l'ouvre dans le Bloc-notes. Dans Excel (Fichier › Ouvrir), l'assistant d'importation peut s'afficher : les choix proposés (délimité, tabulation, UTF-8) conviennent tels quels.
- Les espaces de milliers ne sont retirés que dans les colonnes de valeurs (pas dans les désignations, pour ne pas transformer « 1 100 litres »).

## Imports

- **XLSX** : valeurs seulement (pas de formules ni de mise en forme) ; une date apparaît comme un nombre.
- **PDF protégé par mot de passe** : refusé.
- **PDF de scanner sur iPhone/iPad** : les images JPEG 2000 et JBIG2 sont décodées par l'app (décodeurs livrés avec elle). Si une page reste malgré tout blanche, l'app le signale : la retirer et importer une photo de la page.
- **Dossier sur iPhone/iPad** : « Un dossier entier » dépend de la version d'iOS ; sinon, compresser le dossier dans Fichiers (appui long → Compresser) et importer le .zip, ou sélectionner toutes les photos du dossier.
- **Photos très grandes** : lues à 4000 px maximum, pages redressées à 2400 px maximum.
- **OCR français** : doit être présent dans Windows (c'est le cas sur un Windows en français ; sinon voir le README).

## Sauvegarde d'urgence (Windows)

- **Points de restauration** : avant chaque action (et à l'ouverture, après un import, avant ↶, avant « Nouveau projet », à la fermeture), l'état complet du document est écrit sur le disque. **Projet › Revenir à un état précédent…** en donne la liste (date, heure, action qui allait être faite, nombre de pages, de lots et de cases modifiées). L'état actuel est gardé lui aussi avant de revenir en arrière : on ne perd rien en essayant.
- Les 400 derniers points sont tous gardés ; avant, un toutes les dix minutes, pendant 60 jours. Les images des pages sont gardées une seule fois (une page retirée ou un projet remplacé par un nouveau se retrouvent).
- Ils sont sur l'ordinateur, dans le dossier de l'application (**Projet › Dossier de secours**), pas dans le fichier `.inventaire` : ils ne suivent pas le projet sur un autre ordinateur.
- **Contrôle de la mise en page** après chaque action et chaque saisie qui agrandit une rangée : si l'action a abîmé quelque chose (rangée écrasée, traits dans le désordre, ligne sortie de sa rangée, case de lot perdue, image incohérente), elle est annulée toute seule et un message le dit. L'état refusé est gardé dans `diagnostic` (20 derniers) pour corriger l'application. Un défaut qui était déjà dans le document avant l'action ne bloque pas.
- Un document déjà abîmé par une version précédente n'est pas réparé tout seul : l'application le signale à l'ouverture. Il n'a pas de point de restauration d'avant cette version.
- **Journal** (`journal.log`, même dossier) : chaque action avec son heure, celles qui ont été annulées et pourquoi ; `erreurs.log` garde le détail technique.
- **Rouvrir un document ne change plus rien** : les reprises d'une version précédente (rangées fines réunies, en-têtes, lignes des pages ajoutées, lecture corrigée) ne sont faites qu'une fois, et jamais sur une page dont la mise en page a été retouchée.

## Zoom et « Enregistrer sous » (Windows)

- **Chaque page s'ouvre en vue d'ensemble** (page entière dans la fenêtre), à l'import comme en passant d'une page à l'autre ; plus d'agrandissement à 150 %. Le bouton ⟷ passe à la pleine largeur, et inversement. Une page devenue très longue (beaucoup de lignes ajoutées) s'ouvre à l'échelle d'une feuille : le reste se fait défiler.
- **Enregistrer sous** (à droite d'Exporter) : PDF, texte (.txt) ou projet (.inventaire), dans le dossier et sous le nom choisis. Le PDF est le même que celui d'Exporter (une image par page, texte non sélectionnable).
- Une page où l'on ajoute beaucoup de lignes **s'allonge** ; elle n'est pas encore coupée toute seule en plusieurs pages de la taille d'une feuille (dans le PDF, une page longue est une page plus haute).

## Lignes ajoutées au milieu d'un bloc (Windows et iPad)

- Dans un bloc (plusieurs objets dans une seule rangée imprimée, ex. « STOCKS FOURNISSEURS NON PAYES » et ses fournisseurs), **« Ajouter une ligne vide en dessous / au-dessus »** et **« Ajouter des lignes… »** posent la ligne **juste à côté de la ligne touchée** : un trait est tracé à cet endroit, et la ligne ajoutée a sa case de lot, sa désignation et ses prix. Avant, elle partait sous (ou au-dessus de) tout le bloc.
- La ligne touchée garde avec elle les lignes qui la suivent de près (un fournisseur écrit sur deux lignes reste entier). Sur la 1re ligne du bloc (l'objet et sa description), c'est toute la rangée, comme avant.
- Une ligne vide a la **hauteur d'une ligne**, plus celle de l'espace imprimé autour (sur la 1re ligne d'un gros bloc, elle était énorme).
- Pour donner à chaque fournisseur d'un bloc son propre numéro et ses propres prix sans ajouter de ligne : **clic droit › Séparer ici** sur sa 1re ligne.

## Beaucoup de lignes d'un coup (Windows)

- Un petit **« + » dans la marge de gauche, sur chaque rangée** ouvre le menu de la ligne : ligne vide au-dessus ou en dessous, **« Ajouter des lignes… »** avec 1, 5, 10, 20, 50, 100 ou un nombre au choix (jusqu'à 200), séparer, case de lot. Le clic droit sur une case donne le même menu.
- Chaque ligne ajoutée est une ligne complète du tableau : désignation, prix, et sa **case de lot qui apparaît dès qu'on écrit** dans la ligne (ou tout de suite avec le « + » de gauche). Les lignes restées vides n'ont pas de numéro (« Synchroniser » ne numérote pas des lignes vides).
- **Toutes les lignes arrivent là où on a cliqué, sur cette page** (jamais sur une autre page). S'il reste du blanc en bas, la page garde sa taille ; sinon elle s'allonge. ↶ annule l'ajout en entier.

## Rapidité et une seule fenêtre (Windows)

- L'enregistrement continu relève l'état du projet tout de suite, puis **écrit le fichier en arrière-plan**, et seulement s'il a changé. Avant, le fichier entier (plus de 40 Mo avec les photos) était réécrit deux fois sur l'écran une seconde après chaque saisie et à chaque changement de page : l'application se figeait.
- **Une seule fenêtre à la fois** : si l'application est lancée une 2e fois, la nouvelle fenêtre le dit et se ferme sans rien enregistrer (deux fenêtres écrasaient la copie de secours l'une de l'autre).
- Texte très long dans une désignation : la rangée grandit avec une petite marge, la dernière ligne ne dépasse plus sur la rangée suivante.


## Tableau au bord gauche effacé, réparation à l'ouverture (Windows et iPad)

- Un filet coupé en morceaux (correcteur, encre pâle) compte quand ses morceaux couvrent ensemble la moitié du tableau ; le bord
  le plus à gauche compte dès 45 % s'il touche le haut ou le bas du tableau ; un filet horizontal un peu penché (±3 px) compte
  s'il est présent à 60 % sur sa ligne. Avant, la colonne des désignations des pages 8, 10, 12 et 17 du client disparaissait.
- Un fichier lu par une version précédente est réparé une fois à l'ouverture : chaque page **jamais retouchée** est relue avec le
  texte déjà lu (pas de nouvelle lecture) ; une page ajoutée **encore vide** qui avait perdu des colonnes de son modèle est
  recréée sur ce modèle. Une page déjà retouchée n'est pas relue (à réimporter si besoin). L'état d'avant est gardé dans
  Projet › Revenir à un état précédent.
- « Ajouter une page » ne retire plus une colonne écrite sur la plupart des rangées, même si son filet du bord est effacé.
- Désignation d'un tableau à lots : repliée sur la plus étroite des colonnes où elle peut être rangée (tri par numéro, lot 0) ;
  un long texte tient donc sur toutes les pages. Une colonne de moins de 70 % de la largeur (tableau mal lu) est ignorée.
- Reste : sur une ligne vide ajoutée, un trait d'écriture à la main qui touchait la ligne d'origine (bord d'un numéro entouré)
  est recopié.

## Lignes ajoutées sur un scan penché, sélection de plusieurs lignes (13/11)

- Le filet du haut d'une ligne recopiée est suivi colonne par colonne (± 4 px, lissé par blocs de 32 px) et recopié droit
  et entier ; un petit trou (jusqu'à 150 px, tache de correcteur) est bouché par la colonne voisine ; un filet droit est
  recopié tel quel. Un filet vertical du tableau effacé à cet endroit du scan est redessiné dans les lignes ajoutées.
  Les lignes ajoutées par une version précédente sont corrigées à l'ouverture.
- Windows : appuyer dans la marge de gauche et glisser sélectionne plusieurs lignes (Maj + clic étend) ; clic droit ›
  « Supprimer ces N lignes » ou touche Suppr ; un seul ↶ remet tout. Une ligne ajoutée disparaît, une ligne imprimée est
  retirée de la vente. Quand plus aucune ligne ajoutée ne reste, la page retrouve sa taille d'origine. (iPad : pas encore.)
- « Synchroniser » : un numéro de lot trop long pour un nombre (« 17252252252 ») est traité comme un texte (plus de plantage).

## Texte qui pousse les lignes, lots rangés seulement sur « Synchroniser » (13/11, soir)

- Un long texte tapé est coupé exactement comme dans la case de saisie (même largeur, même règle de coupure, espace en
  tête compris) : chaque ligne de texte en plus agrandit la rangée, ce qui suit descend, rien ne chevauche. Les pages déjà
  touchées par une version précédente sont recalculées à l'ouverture.
- Un numéro de lot tapé ne déplace plus rien : la ligne reste où elle est. Elle n'est rangée que par le bouton
  « Synchroniser » (barre du haut), dans l'ordre des numéros tapés ; une ligne qu'on ne peut pas ranger sans casser
  l'ordre reste à sa place (rien de forcé). Un projet déjà rangé par une ancienne version remet les lignes à leur place
  imprimée jusqu'au prochain « Synchroniser ».
- Barre du haut : « Verrouiller » retiré, « Recadrer la page… » déplacé dans le menu Mise en page, bouton
  « Synchroniser » à la place.
- Lignes fines vides : le filet vertical est suivi colonne par colonne, il ne pâlit plus entre deux colonnes.

## Lignes ajoutées : mêmes traits que la page (15/11)

- Les filets verticaux d'une ligne ajoutée (et d'une rangée agrandie par un long texte) sont relevés sur la page à
  l'endroit même de l'ajout (± 64 rangées autour, filets horizontaux exclus) : une abscisse encrée sur au moins 3/4 de ces
  rangées est un filet, recopié avec son encre (même place au pixel près, même épaisseur, même noir). Le bord gauche ou
  droit du tableau est donc prolongé même s'il n'est pas une colonne lue ; une écriture à cheval sur un filet (chiffre
  rouge, parenthèse) n'est plus recopiée.
- Un filet du tableau effacé à cet endroit du scan est redessiné avec le trait du filet voisin le plus proche (même
  épaisseur, même encre), plus avec un gris fixe.
- Le filet du haut de chaque ligne ajoutée est celui qui sépare les deux rangées voisines (redressé) ; là où une écriture
  le croise ou où il est effacé, la colonne vient du filet de la rangée recopiée.

## PDF exporté : texte sélectionnable et copiable (09/12)

- Chaque page du PDF exporté porte, par-dessus l'image, le texte de la page en invisible (comme un PDF passé à l'OCR,
  police standard Helvetica, rien d'embarqué) : on peut sélectionner, copier-coller et rechercher dans Adobe Reader,
  Aperçu, Edge… Texte imprimé non retouché : placé exactement sur son encre ; texte tapé ou corrigé : placé comme il est
  dessiné (mêmes lignes, même alignement) ; numéros de lot compris ; ordre de lecture de haut en bas, de gauche à droite.
- Le texte copié est celui que l'application a lu ou que l'on a tapé : une écriture à la main lue de travers à
  l'import ressort telle quelle (comme dans la case à l'écran). Les caractères hors de la table WinAnsi (✓, émojis…)
  deviennent « ? ».
- Même PDF, octet pour octet, sur Windows et sur iPad (test « Export PDF identique à Windows »).

## Jamais bloqué, jamais cassé : refonte du 12/12 (Clergerie)

Banc d'essai élargi : page « façon Clergerie » (gros bloc de lignes dans une rangée) ajoutée aux pages de test, profil de
manipulations d'un client (lignes manuscrites ajoutées ligne par ligne, petites cases de lot, numéros, place du numéro,
Synchroniser, texte long, lignes supprimées), et nouveaux contrôles à chaque pas : chaque ligne affichée une fois et une
seule à l'écran, aucune case cachée sous une autre ni hors de la page, aucune ligne agrandie posée sur la suivante,
aucune écriture imprimée coupée par une bande, traits du tableau toujours présents sur l'image finale.
Causes trouvées et corrigées (Windows et iPad, identiques) :
- Ligne agrandie (texte tapé) au-dessus d'une ligne encore vide (ligne ajoutée pas encore écrite) : la bande passait sous
  la ligne vide, la ligne agrandie la recouvrait et on ne pouvait plus la toucher. La bande est posée juste sous le texte,
  au-dessus de la ligne suivante, jamais dans une écriture. Les projets abîmés sont réparés à l'ouverture.
- Ligne vide voisine d'une ligne rangée par « Synchroniser » (ou supprimée) : découpée avec elle mais jamais recollée,
  elle disparaissait de l'écran. Les morceaux se calculent sur toutes les lignes de la rangée ; une ligne n'appartient
  qu'à un morceau.
- Mode « lots 0 sur une page à part » : les lignes rangées par numéro ou déplacées à la main disparaissaient (découpées
  sans être recollées).
- Ligne recollée dans un tableau d'un autre nombre de colonnes : case hors de la page ou posée sur une autre.
- Traits du tableau des lignes recollées (Synchroniser, lots 0) : relevés sur une seule rangée de pixels (un trait pâle
  disparaissait sur toute la ligne) ; maintenant relevés comme pour les lignes ajoutées, dans la rangée même, au-dessus et
  au-dessous séparément (bord de tableau, petit tableau de page ajoutée compris).
- Deux « Réduire la rangée » au même endroit : la 1re coupe remontait dans l'écriture du dessus (titre coupé).
- « Séparer ici » (ou ligne ajoutée) dans un écart agrandi à la souris : le filet s'affichait au bout de l'écart, loin
  de sa rangée (trait décalé de la case de lot, traits manquants après Synchroniser). Il est posé au bord de l'écart ; les
  projets déjà faits ainsi s'affichent avec le filet à sa place.
- Écriture lue à l'import mais sans texte : comptée comme du contenu de la rangée (jamais coupée).
- Filet de sécurité de l'application : une action qui rendrait une ligne invisible, cachée sous une autre ou hors de la
  page est annulée d'elle-même (rien n'est abîmé, on continue).
Reste : une ligne lue par-dessus une autre à l'import (écriture à la main sur deux lignes) peut être coupée par une
ligne ajoutée juste entre les deux ; un morceau recollé garde le papier de sa page d'origine (léger rectangle plus clair).
