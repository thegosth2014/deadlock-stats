// Cas de test de l'historique de recherche, partagés entre l'overlay (Electron) et le site.
// `ctx()` fournit { page, restart } : restart() relance l'appli / recharge la page en gardant les données.
'use strict';
const { test, expect } = require('@playwright/test');

const KEY = 'deadlockstats:recentPlayers';

function defineHistoryTests(ctx) {
  const page = () => ctx().page;
  const recent = () => page().locator('#recentSearches');
  const items = () => page().locator('#recentSearches .recent-item');
  const names = () => page().locator('#recentSearches .recent-name').allInnerTexts();
  const stored = () => page().evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), KEY);
  const seed = (v) => page().evaluate(([k, s]) => localStorage.setItem(k, s), [KEY, typeof v === 'string' ? v : JSON.stringify(v)]);

  async function search(q) {
    const input = page().locator('#searchInput');
    await input.fill(q);
    await input.press('Enter');
  }
  // Recherche par nom puis clic sur le premier résultat
  async function openByName(q, expected = q) {
    await search(q);
    await page().locator('#searchResults .result').first().click();
    await expect(page().locator('#playerView .name')).toContainText(expected);
  }
  async function openById(id, expected) {
    await search(String(id));
    if (expected) await expect(page().locator('#playerView .name')).toContainText(expected);
  }
  // Barre de recherche vide + focus : c'est là que l'historique s'affiche
  async function showHistory() {
    const input = page().locator('#searchInput');
    await input.fill('');
    await input.blur();
    await input.click();
  }

  test('historique vide : rien ne s\'affiche', async () => {
    await showHistory();
    await expect(recent()).toBeEmpty();
  });

  test('un profil ouvert depuis la recherche est enregistré, avec pseudo et avatar', async () => {
    await openByName('Alpha');
    await showHistory();
    await expect(recent()).toContainText('Recherches récentes');
    expect(await names()).toEqual(['Alpha']);
    await expect(items().first().locator('img')).toHaveAttribute('src', 'https://avatars.example.test/1.png');
    expect((await stored())[0]).toMatchObject({ id: 1001, name: 'Alpha' });
  });

  test('recherche directe par SteamID64 et par [U:1:x]', async () => {
    await openById('76561197960266730', 'Bravo'); // 76561197960265728 + 1002
    await openById('[U:1:1001]', 'Alpha');
    await showHistory();
    expect(await names()).toEqual(['Alpha', 'Bravo']);
  });

  test('pas de doublon : rouvrir un joueur le remet en tête', async () => {
    await openByName('Alpha');
    await openByName('Bravo');
    await openByName('Alpha');
    await showHistory();
    expect(await names()).toEqual(['Alpha', 'Bravo']);
  });

  test('12 joueurs maximum, le plus ancien sort', async () => {
    for (let i = 0; i < 13; i++) await openById(2000 + i, `Joueur-${String(i).padStart(2, '0')}`);
    await showHistory();
    const n = await names();
    expect(n).toHaveLength(12);
    expect(n[0]).toBe('Joueur-12');
    expect(n).not.toContain('Joueur-00');
  });

  test('× retire un seul joueur, sans ouvrir son profil, et la liste reste ouverte', async () => {
    await openByName('Alpha');
    await openByName('Bravo');
    await page().locator('#playerView').evaluate((v) => { v.innerHTML = ''; });
    await showHistory();
    await items().filter({ hasText: 'Bravo' }).locator('.recent-del').click();
    expect(await names()).toEqual(['Alpha']);
    await expect(page().locator('#playerView')).toBeEmpty();
    expect((await stored()).map((x) => x.id)).toEqual([1001]);
  });

  test('« Tout effacer » vide l\'historique', async () => {
    await openByName('Alpha');
    await showHistory();
    await page().locator('#recentClear').click();
    await expect(recent()).toBeEmpty();
    expect(await stored()).toEqual([]);
  });

  test('clic et touche Entrée sur un joueur de l\'historique rouvrent son profil', async () => {
    await openByName('Alpha');
    await openByName('Bravo');
    await showHistory();
    await items().filter({ hasText: 'Alpha' }).click();
    await expect(page().locator('#playerView .name')).toContainText('Alpha');
    await showHistory();
    await items().filter({ hasText: 'Bravo' }).focus();
    await page().keyboard.press('Enter');
    await expect(page().locator('#playerView .name')).toContainText('Bravo');
  });

  test('taper masque l\'historique, vider la barre le réaffiche', async () => {
    await openByName('Alpha');
    await showHistory();
    await expect(items()).toHaveCount(1);
    await page().locator('#searchInput').pressSequentially('Br');
    await expect(recent()).toBeEmpty();
    await page().locator('#searchInput').fill('');
    await page().locator('#searchInput').dispatchEvent('input');
    await expect(items()).toHaveCount(1);
  });

  test('pseudo piégé (HTML) affiché comme du texte, jamais exécuté', async () => {
    await openByName('Pirate', 'Pirate');
    await showHistory();
    await expect(items().first()).toContainText('<img src=x');
    await expect(page().locator('#recentSearches img[src="x"]')).toHaveCount(0);
    expect(await page().evaluate(() => window.__xss)).toBeUndefined();
  });

  test('joueur sans avatar : pastille vide à la place de l\'image', async () => {
    await openByName('SansAvatar');
    await showHistory();
    await expect(items().first().locator('.recent-noimg')).toHaveCount(1);
  });

  test('joueur sans profil Steam : nommé « Joueur <id> »', async () => {
    await openById(3000, 'Joueur 3000');
    await showHistory();
    expect(await names()).toEqual(['Joueur 3000']);
  });

  test('profil privé (aucun match) : quand même enregistré', async () => {
    await openById(1005);
    await expect(page().locator('#playerView')).toContainText('Aucun match');
    await showHistory();
    expect(await names()).toEqual(['Prive']);
  });

  test('joueur introuvable (404) : erreur affichée, rien d\'enregistré', async () => {
    await openById(9999);
    await expect(page().locator('#playerView .err')).toContainText('404');
    expect(await stored()).toBeNull();
  });

  for (const [label, value] of [
    ['texte « undefined »', 'undefined'],
    ['JSON invalide', '{pas du json'],
    ['objet au lieu d\'une liste', '{"id":1001}'],
    ['chaîne JSON', '"abc"'],
    ['nombre', '42'],
  ]) {
    test(`historique corrompu (${label}) : ignoré, la recherche marche toujours`, async () => {
      await seed(value);
      await showHistory();
      await expect(recent()).toBeEmpty();
      await openByName('Alpha');
      await showHistory();
      expect(await names()).toEqual(['Alpha']);
    });
  }

  test('entrées invalides ou piégées dans l\'historique : écartées', async () => {
    await seed([
      null, 'texte', { name: 'sans id' }, { id: 'x" onmouseover="window.__xss=1' }, { id: -5, name: 'négatif' },
      { id: 1002, name: 'Bravo', avatar: 'javascript:alert(1)' },
      { id: 1002, name: 'Bravo doublon' },
      { id: 1001, name: '' },
    ]);
    await showHistory();
    expect(await names()).toEqual(['Bravo', 'Joueur 1001']);
    await expect(page().locator('#recentSearches img')).toHaveCount(0); // avatar non https écarté
    expect(await page().evaluate(() => window.__xss)).toBeUndefined();
    await items().filter({ hasText: 'Bravo' }).click();
    await expect(page().locator('#playerView .name')).toContainText('Bravo');
  });

  test('ton propre compte n\'apparaît pas dans l\'historique', async () => {
    await openByName('Alpha');
    await openByName('Bravo');
    await page().locator('#setMeBtn').click(); // Bravo devient « mon compte »
    await expect(page().locator('#playerView .tag')).toHaveText('Moi');
    await showHistory();
    expect(await names()).toEqual(['Alpha']);
    await openByName('Bravo'); // le rouvrir ne l'ajoute pas
    await showHistory();
    expect(await names()).toEqual(['Alpha']);
  });

  test('changement rapide de joueur : le dernier demandé reste affiché', async () => {
    await search('1006'); // réponse lente (2,5 s)
    await openById(1007, 'Rapide');
    await page().waitForTimeout(3500); // la réponse lente arrive après
    await expect(page().locator('#playerView .name')).toContainText('Rapide');
    await showHistory();
    expect(await names()).toEqual(['Rapide']); // le profil abandonné n'est pas enregistré
  });

  test('l\'historique survit à un redémarrage', async () => {
    await openByName('Alpha');
    await openByName('Bravo');
    await ctx().restart();
    await showHistory();
    expect(await names()).toEqual(['Bravo', 'Alpha']);
  });

  test('stockage indisponible : la recherche et le profil marchent quand même', async () => {
    await page().evaluate(() => {
      const fail = () => { throw new Error('stockage bloqué'); };
      Object.defineProperty(window, 'localStorage', { configurable: true, get: () => ({ getItem: fail, setItem: fail, removeItem: fail }) });
    });
    await openByName('Alpha');
    await showHistory();
    await expect(recent()).toBeEmpty();
  });
}

module.exports = { defineHistoryTests, KEY };
