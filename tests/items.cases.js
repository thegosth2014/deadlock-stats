// Cas de test de la fiche d'un item (clic sur son icône), partagés entre l'overlay et le site.
'use strict';
const { test, expect } = require('@playwright/test');

function defineItemTests(ctx) {
  const page = () => ctx().page;
  const pop = () => page().locator('#itemPop');

  async function openBuilds() {
    await page().locator('.tabs button[data-tab="builds"]').click();
    await expect(page().locator('#buildsView .item[data-item="501"]').first()).toBeVisible();
  }
  async function openMatch() {
    const input = page().locator('#searchInput');
    await input.fill('1001');
    await input.press('Enter');
    await page().locator('#playerView [data-match]').first().click();
    await expect(page().locator('#playerView .pl .item[data-item="501"]')).toBeVisible();
  }

  test('clic sur un item : nom, type, tier, prix, texte de la capacité et stats', async () => {
    await openBuilds();
    await page().locator('#buildsView .item[data-item="501"]').first().click();
    await expect(pop()).toBeVisible();
    await expect(pop().locator('.ipop-name')).toHaveText('Sacrifice rituel');
    await expect(pop()).toContainText('Arme · Tier 3 · 3 200 âmes');
    await expect(pop().locator('.isec-name')).toHaveText(['Bonus', 'Actif']);
    await expect(pop().locator('.idesc .hl')).toHaveText("170 % d'âmes bonus");
    const stats = await pop().locator('.istat').allInnerTexts();
    expect(stats.map((s) => s.replace(/\s+/g, ' ').trim())).toEqual([
      'Dégâts des armes contre les PNJ 30 %',
      'Temps de récupération 270 s',
      'Durée 160 s',
      "Portée d'incantation 7m", // pas de « 7m m »
    ]); // valeurs à 0 / -1 et propriétés sans libellé : écartées
  });

  test('HTML piégé dans la description : affiché sans balise, jamais exécuté', async () => {
    await openBuilds();
    await page().locator('#buildsView .item[data-item="501"]').first().click();
    await expect(pop().locator('.idesc')).toContainText('lien');
    await expect(pop().locator('.ipop-card img')).toHaveCount(1); // seulement l'icône de l'item
    await expect(pop().locator('script, a, [onerror]')).toHaveCount(0);
    await page().waitForTimeout(300);
    expect(await page().evaluate(() => window.__xss)).toBeUndefined();
  });

  test('item sans sections détaillées : description simple ; sans rien : message', async () => {
    await openBuilds();
    await page().locator('#buildsView .item[data-item="502"]').first().click();
    await expect(pop().locator('.idesc')).toHaveText('Augmente la taille du chargeur.');
    await expect(pop().locator('.idesc .hl')).toHaveText('taille du chargeur');
    await page().keyboard.press('Escape');
    await page().locator('#buildsView .item[data-item="503"]').first().click();
    await expect(pop()).toContainText('Pas de description pour cet item.');
  });

  test('fermeture : ×, clic à côté, Échap ; une seule fiche à la fois', async () => {
    await openBuilds();
    const tile = page().locator('#buildsView .item[data-item="501"]').first();
    await tile.click();
    await pop().locator('.ipop-close').click();
    await expect(pop()).toHaveCount(0);
    await tile.click();
    await pop().click({ position: { x: 5, y: 5 } }); // le fond assombri
    await expect(pop()).toHaveCount(0);
    await tile.click();
    await pop().locator('.ipop-card').click(); // clic dans la fiche : elle reste ouverte
    await expect(pop()).toHaveCount(1);
    await page().keyboard.press('Escape');
    await expect(pop()).toHaveCount(0);
    await expect(tile).toBeFocused(); // le focus revient sur l'icône
    // Une autre fiche remplace la précédente (jamais deux empilées)
    await tile.click();
    await page().evaluate(() => document.querySelector('#buildsView .item[data-item="502"]')
      .dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await expect(pop()).toHaveCount(1);
    await expect(pop().locator('.ipop-name')).toHaveText('Chargeur étendu');
  });

  test('clavier : Entrée sur une icône ouvre sa fiche', async () => {
    await openBuilds();
    await page().locator('#buildsView .item[data-item="502"]').first().focus();
    await page().keyboard.press('Enter');
    await expect(pop().locator('.ipop-name')).toHaveText('Chargeur étendu');
  });

  test('détail d\'un match : la fiche s\'ouvre sans quitter le match', async () => {
    await openMatch();
    await page().locator('#playerView .pl .item[data-item="501"]').click();
    await expect(pop().locator('.ipop-name')).toHaveText('Sacrifice rituel');
    await page().keyboard.press('Escape');
    await expect(page().locator('#playerView .pl')).toHaveCount(2); // toujours sur le match
  });

  test('détail d\'un match : clic sur un joueur → son build dans l\'ordre, par phase, items revendus grisés', async () => {
    await openMatch();
    const row = page().locator('#playerView .pl[data-build-of="1001"]');
    const build = row.locator('.pl-build');
    await expect(build).toBeHidden();
    await expect(row.locator('> .items .item')).toHaveCount(2); // 502 revendu : pas dans l'inventaire final
    await row.locator('.top .num').first().click();
    await expect(build).toBeVisible();
    await expect(row.locator('.top')).toHaveAttribute('aria-expanded', 'true');
    // Ordre d'achat : 501 (2:00), 502 (15:00, revendu à 26:40), 503 (28:20)
    expect(await build.locator('.build-buy .item').evaluateAll((els) => els.map((e) => e.dataset.item))).toEqual(['501', '502', '503']);
    await expect(build.locator('.build-buy .when')).toHaveText(['2:00', '15:00', '28:20']);
    await expect(build.locator('.build-phase')).toHaveCount(3);
    await expect(build.locator('.build-buy.sold .item')).toHaveAttribute('data-item', '502');
    await expect(build.locator('.build-sum')).toContainText('3 achats');
    await expect(build.locator('.build-sum')).toContainText('1 revendus');
    // Clic sur un item du build : sa fiche, le build reste ouvert
    await build.locator('.item[data-item="503"]').click();
    await expect(pop()).toBeVisible();
    await page().keyboard.press('Escape');
    await expect(build).toBeVisible();
    // Le nom mène toujours au profil ; un 2e clic sur la ligne referme le build
    await row.locator('.top .num').first().click();
    await expect(build).toBeHidden();
    await expect(row.locator('> .items')).toBeVisible();
  });
}

module.exports = { defineItemTests };
