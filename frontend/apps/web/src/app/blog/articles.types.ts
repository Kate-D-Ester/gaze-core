import type { figures } from "./figures"

export type Article = {
  intro: string
  sections: [keyof typeof figures | null, string, ...string[]][]
}
