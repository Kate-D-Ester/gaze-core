import assert from "node:assert/strict"
import type { Page } from "playwright-core"

export async function checkAssemblyModes(page: Page) {
  assert.equal(await page.locator("#mode").inputValue(), "both")
  for (const mode of ["left", "right", "both"]) {
    await page.locator("#mode").selectOption(mode)
    await page.waitForURL((url) => url.searchParams.get("mode") === mode)
    const roles = mode === "both" ? ["left", "right", "scene"] : [mode, "scene"]
    for (const view of ["assembly", "top", "stand", "eyes", "feeds"]) {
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
      if (view === "feeds") {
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
