import { notFound } from "next/navigation"
import { ArrowUpRight } from "lucide-react"
import { SiteShell } from "../../home/landing"
import { setups } from "../../home/setups"
import { Illustration } from "../../home/studio"
import { articles } from "../articles"
import type { Article } from "../articles.types"
import { figures } from "../figures"
import "../../home/landing.css"
import "../../home/studio.css"
import "../journal.css"

export const dynamicParams = false

export function generateStaticParams() {
  return setups.map(({ slug }) => ({ slug }))
}

function findSetup(slug: string) {
  return setups.find((setup) => setup.slug === slug) ?? notFound()
}

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">) {
  const setup = findSetup((await params).slug)
  return {
    title: `${setup.article} — GazeCore Journal`,
    description: articles[setup.slug].intro,
  }
}

export default async function Post({ params }: PageProps<"/blog/[slug]">) {
  const setup = findSetup((await params).slug)
  const story: Article = articles[setup.slug]
  const next = setups[(setups.indexOf(setup) + 1) % setups.length]
  return (
    <SiteShell>
      <main className="gc-wrap gc-post">
        <article>
          <a href="/#journal" className="gc-link">
            ← Engineering journal
          </a>
          <header>
            <div>
              <p className="gc-kicker">{setup.name}</p>
              <h1>{setup.article}</h1>
              <p>{story.intro}</p>
            </div>
            <Illustration setup={setup} />
          </header>
          <div className="gc-prose">
            {story.sections.map(([figure, heading, ...paragraphs], index) => (
              <section key={heading}>
                <span className="gc-kicker">
                  Step {String(index + 1).padStart(2, "0")}
                </span>
                <h2>{heading}</h2>
                {paragraphs.map((paragraph) => (
                  <p key={paragraph}>{paragraph}</p>
                ))}
                {figure && figures[figure]}
              </section>
            ))}
            {setup.route && (
              <a href={setup.route} className="gc-action">
                {setup.action}
                <ArrowUpRight size={17} />
              </a>
            )}
            <a className="gc-next" href={`/blog/${next.slug}`}>
              <span className="gc-kicker">Read next</span>
              {next.article} →
            </a>
          </div>
        </article>
      </main>
    </SiteShell>
  )
}
