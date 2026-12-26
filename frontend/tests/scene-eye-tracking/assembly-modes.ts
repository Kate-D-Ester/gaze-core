import assert from "node:assert/strict"
import type { Page } from "playwright-core"

export async function checkAssemblyModes(page: Page) {
  assert.equal(await page.locator("#mode").inputValue(), "both")
  const start = page.url()
  const link = new URL(start)
  link.searchParams.set("view", "distance")
  await page.goto(link.href)
  assert.ok(await page.locator(".range-controls").isVisible())
  await page.locator("[data-mm='5000']").click()
  await page.locator("[data-aim='left']").click()
  await page.locator("#mode").selectOption("right")
  await page.waitForURL((url) => url.searchParams.get("mode") === "right")
  for (const selector of [
    "[data-view=distance]",
    "[data-mm='5000']",
    "[data-aim=left]",
  ]) {
    assert.equal(
      await page.locator(selector).getAttribute("aria-pressed"),
      "true"
    )
  }
  await page.goto(start)
  for (const mode of ["left", "right", "both"]) {
    await page.locator("#mode").selectOption(mode)
    await page.waitForURL((url) => url.searchParams.get("mode") === mode)
    const roles = mode === "both" ? ["left", "right", "scene"] : [mode, "scene"]
    for (const view of [
      "assembly",
      "top",
      "stand",
      "eyes",
      "distance",
      "feeds",
    ]) {
      await page.locator('[data-view="' + view + '"]').click()
      const help = page.getByRole("button", { name: "About this view" })
      const tip = page.getByRole("tooltip")
      await help.hover()
      assert.ok(await tip.isVisible())
      await help.click()
      await page.mouse.move(5, 5)
      assert.ok(await tip.isVisible())
      await page.keyboard.press("Escape")
      assert.ok(await tip.isHidden())
      if (view === "distance") {
        assert.ok(await page.locator("#rig").isVisible())
        assert.ok(await page.locator("#feeds").isVisible())
        assert.ok(await page.locator(".poses").isHidden())
        const preview = page.locator("#feeds figure canvas").first()
        const image = () =>
          preview.evaluate((c: HTMLCanvasElement) => c.toDataURL())
        await page.locator("[data-aim='bridge']").click()
        await page.locator("[data-mm='250']").click()
        const close = await image()
        assert.match(
          await page.locator("#caption").innerText(),
          mode === "both" ? /11\.8/ : /single eye/i
        )
        await page.locator("[data-mm='5000']").click()
        assert.ok((await image()) !== close)
        assert.match(
          await page.locator("#caption").innerText(),
          mode === "both" ? /0\.68/ : /single eye/i
        )
        await page.locator("[data-mm='250']").click()
        await page.locator("[data-aim='right']").click()
        if (mode !== "right")
          assert.match(
            await page.locator("#caption").innerText(),
            /left pupil/i
          )
        continue
      }
      if (view === "feeds") {
        assert.ok(await page.locator(".poses").isVisible())
        assert.deepEqual(
          await page
            .locator("#feeds figure")
            .evaluateAll((nodes) =>
              nodes.map((node) => node.getAttribute("data-role"))
            ),
          roles
        )
        continue
      }
      const labels = await page.locator("#leaders text").allTextContents()
      assert.equal(labels.includes("Scene / ESP"), view !== "eyes")
      for (const eye of ["left", "right"]) {
        const label = eye === "left" ? "Left eye" : "Right eye"
        assert.equal(labels.includes(label), roles.includes(eye))
        assert.equal(
          await page.locator("#" + eye + "Mount").count(),
          Number(roles.includes(eye))
        )
      }
    }
  }
}
