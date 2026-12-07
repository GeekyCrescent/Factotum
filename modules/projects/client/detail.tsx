/** One project's timeline (criterion 29), or why there is none to show. */

import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Project } from '../types.ts'
import type { ViewProps } from './contract.ts'
import { AREA_LABEL, COPY } from './copy.ts'
import { frontById, isStale, obsidianHref, todayIso, touchedLabel } from './model.ts'
import { FrontLine } from './front-line.tsx'
import { Roadmap } from './roadmap.tsx'
import { LoadState } from './states.tsx'
import { useProjects } from './use-projects.ts'

function Notice({ title, children }: { readonly title: string; readonly children: ComponentChildren }) {
  return (
    <div class="p-notice">
      <div class="p-notice-title">{title}</div>
      {children}
    </div>
  )
}

function Body({ project, vault }: { readonly project: Project; readonly vault: string }) {
  const [frontId, setFrontId] = useState<string | undefined>(undefined)
  const today = todayIso(new Date())
  const front = frontById(project, frontId)
  const title = useRef<HTMLHeadingElement>(null)
  // The row that was tapped is gone: the focus goes to what replaced it, not to the page.
  useEffect(() => title.current?.focus(), [])
  return (
    <>
      <header class="p-head">
        <h1 class="p-title" tabIndex={-1} ref={title}>
          {project.name}
        </h1>
        <div class="p-sub">
          <span class="p-area">{AREA_LABEL[project.area]}</span>
          <span class="mono"> · {touchedLabel(project, today)}</span>
        </div>
        {project.blockedBy === null ? null : (
          <div class="p-blocked">
            <span aria-hidden="true">■ </span>
            {COPY.blocked}: {project.blockedBy}
          </div>
        )}
      </header>

      {project.fronts.length > 1 ? (
        <div class="p-fronts" role="group" aria-label={COPY.fronts}>
          {project.fronts.map((f) => (
            <button key={f.id} type="button" class="chip" aria-pressed={f.id === front?.id} onClick={() => setFrontId(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      ) : null}

      {project.problem !== null ? (
        <Notice title={COPY.problem}>
          <p>{project.problem}</p>
        </Notice>
      ) : !project.formatted ? (
        project.retomo === null ? (
          <Notice title={COPY.unregisteredTitle}>
            <p>{COPY.unregisteredBody}</p>
          </Notice>
        ) : (
          <Notice title={COPY.unformattedTitle}>
            <p>{COPY.unformattedBody}</p>
            <p>
              <strong>{COPY.retomo}:</strong> {project.retomo}
            </p>
          </Notice>
        )
      ) : front === undefined ? (
        <Notice title={COPY.state}>
          <p>{COPY.emptyTimeline}</p>
        </Notice>
      ) : (
        <>
          <FrontLine key={front.id} front={front} stale={isStale(project, today)} today={today} />
          <Roadmap key={`r-${front.id}`} front={front} />
        </>
      )}

      <a class="btn p-obsidian" href={obsidianHref(vault, project.file)}>
        {COPY.openInObsidian}
      </a>
    </>
  )
}

export function Detail({ view, slug }: { readonly view: ViewProps; readonly slug: string }) {
  const { load, retry } = useProjects(view.api)
  const project = load.kind === 'ok' ? load.view.projects.find((p) => p.slug === slug) : undefined
  return (
    <div class={`p-screen${project === undefined ? '' : ` p-area-${project.area}`}`}>
      <button type="button" class="p-back" onClick={() => view.navigate('')}>
        {COPY.back}
      </button>
      <LoadState load={load} retry={retry} />
      {load.kind !== 'ok' ? null : project === undefined ? (
        <Notice title={COPY.notFoundTitle}>
          <p>{COPY.notFoundBody}</p>
        </Notice>
      ) : (
        <Body key={project.slug} project={project} vault={load.view.obsidianVault} />
      )}
    </div>
  )
}
