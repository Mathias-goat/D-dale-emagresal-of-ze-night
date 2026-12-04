# NEON DÉDALE — Laser maze

Défi « Dédale emagresal of ze night » (Laser Game Evolution), Nuit de l'Info.

## Lancer

**Sans serveur** : ouvrir `public/index.html` dans un navigateur. Tout marche, classement en local.

**Avec serveur** (classement partagé + vue visiteur en direct) :

```bash
npm install
npm start          # http://localhost:3000
```

- Vue visiteur : bouton « 👁 Vue visiteur » dans le menu, ou `http://localhost:3000/?spectate`
- Les scores sont stockés dans `scores.json`.

## Commandes

| | Solo | Duel J1 | Duel J2 |
|---|---|---|---|
| Bouger | ZQSD ou flèches | ZQSD | Flèches |
| Tirer | Souris (clic) ou Espace | Espace | Entrée / Shift droit |
| Brèche | Clic droit ou E | E | Ctrl droit / `/` |

P / Échap : pause · R : rejouer · M : musique · N : bruitages. Joystick + boutons sur mobile.

## Ce qui répond au cahier des charges

- **Labyrinthe 2D procédural** : nouveau à chaque niveau (backtracker + boucles).
- **Portes à effets** : 24 effets (bonus, malus, chaos). Commandes inversées, points inversés, téléportation, brouillard, miroir, disco, sons étranges, triple laser, ricochet, radar, bouclier, perte des commandes…
- **Les effets changent avec le temps** : chaque porte a 1 à 3 effets qui tournent, et elle peut muter après ton passage.
- **L'apparence ne révèle pas tout** : certaines portes sont déguisées (`?`), d'autres mentent sur leur couleur.
- **Séquences secrètes** : 3 portes d'une certaine couleur réelle à la suite déclenchent un effet spécial (4 combos à trouver).
- **Murs destructibles** : la brèche ouvre un raccourci… ou coûte −3 s si le mur fissuré est blindé (les deux se ressemblent).
- **5 modes** : Arcade (90 s, temps bonus), Contre-la-montre (5 labyrinthes), Campagne (5 étages + boss final « le Gardien »), Carnage (vagues de drones infinies), Duel local (tournoi 5 manches).
- **4 personnages** (modes solo) : Richard (tir rapide, +25 % de points), Tony (frappe au corps-à-corps, plus rapide), Don Juan (onde de choc aux portes, brèche qui casse tous les murs fissurés), Rasmus (laser perçant de sniper).
- **Règles visibles** : écran « Règles du jeu » (bouton ?, touche H, menu, pause), objectif + distance à la sortie, astuces qui s'affichent pendant la partie, chaque porte explique son effet.
- **Classements** : score, portes, tirs (clics), précision, nombre de fois touché, brèches. Local + serveur.
- **Multijoueur local : tournoi en 5 manches** (2 joueurs, 1 clavier). Chaque manche a son arène symétrique et sa règle :
  1. **Élimination** (Le Hangar) : premier à 5 touches.
  2. **Capture du cristal** (Les Deux Bases) : voler le cristal adverse et le ramener, 2 captures.
  3. **Roi de la zone** (L'Anneau) : rester seul dans la zone mobile jusqu'à 100 %.
  4. **Collecte d'énergie** (labyrinthe symétrique généré) : 10 orbes, portes actives, drones neutres.
  5. **Ricochet mortel** (La Salle des miroirs) : lasers qui rebondissent, on peut se toucher soi-même.
  Premier à 3 manches gagnées. On peut aussi jouer une seule manche depuis le menu.
- **Bots** : drones qui patrouillent, te traquent et tirent.
- **Vue visiteur** temps réel via Socket.IO.
- **Bande son libre de droits** : musique synthwave et bruitages générés en direct avec Web Audio, aucun fichier.

## Optimisation

- Décor du labyrinthe pré-rendu une fois sur un canvas hors écran (redessiné seulement quand un mur saute).
- Halos lumineux en sprites mis en cache (pas de `shadowBlur` à chaque frame).
- Un seul BFS (champ de flux) partagé par tous les drones, recalculé seulement quand un joueur change de case.
- Pool de particules sans allocation, HUD mis à jour uniquement quand une valeur change.
- Un seul `AudioContext` pour tout le son.
- Pendant la partie, le décor animé derrière le jeu est figé (c'était la cause principale du lag).
- Brouillard calculé en basse résolution, effet disco fait dans le canvas (plus de filtre CSS).
- Qualité automatique : si le jeu tombe sous 50 FPS, il allège les graphismes tout seul. Touche F = compteur FPS.
