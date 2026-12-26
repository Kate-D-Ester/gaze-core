import { createElement } from "react"
import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import { TrackingChoice } from "./TrackingChoice"

const props = { account: "Test account", onWebcam() {}, onSignOut() {} }

test("API key users can open webcam tracking and get account sign-in guidance", () => {
  const html = renderToStaticMarkup(createElement(TrackingChoice, props))
  expect(html).toContain(">Webcam tracking</button>")
  expect(html).not.toContain(">Scene tracking</button>")
  expect(html).toContain("Google or email")
  expect(html).toContain(">Sign out</button>")
})

test("signed-in users can choose both trackers before enabling any camera", () => {
  const html = renderToStaticMarkup(
    createElement(TrackingChoice, { ...props, onScene() {} })
  )
  expect(html).toContain(">Webcam tracking</button>")
  expect(html).toContain(">Scene tracking</button>")
  expect(html).not.toContain("<video")
})
