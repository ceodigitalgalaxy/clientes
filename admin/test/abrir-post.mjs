/* Clicar num post abre o cartão da demanda ligada a ele (o mesmo do quadro).
   Para os testes que conferem os detalhes do post: abre o cartão e toca em "Ver post". */
export async function abrirPost(page, selector) {
  await page.click(selector);
  const which = await Promise.race([
    page.waitForSelector("#content-drawer[open]", { timeout: 8000 }).then(() => "post"),
    page.waitForSelector("#task-drawer[open]", { timeout: 8000 }).then(() => "demanda")
  ]);
  if (which === "demanda") {
    await page.click("#task-drawer [data-task-content]");
    await page.waitForSelector("#content-drawer[open]");
  }
}
