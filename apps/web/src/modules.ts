/**
 * The client half of every bundled module, and what the shell hands each one.
 *
 * Static imports, because a bundler cannot bundle what it cannot see in the import graph. The
 * consequence is accepted and measured later if it matters: the bundle carries the code of
 * modules that are switched off. What the shell will not do is RENDER one the server has not
 * declared — enabled is a server fact.
 *
 * THE CONTRACT GREW WITH THE CLIENT DESIGN (spec 2026-09-18, design D3; ADR-0010), and it grew
 * here, not in `packages/core`: a module meets it STRUCTURALLY, declaring the props it uses by
 * hand, and imports nothing new. A module that declares fewer props than these still fits — which
 * is why `modules/example` did not change.
 */

import type { ComponentType } from 'preact'
import type { ModuleApi } from './api.ts'
import type { HostView } from './hosts.ts'
import type { Pending } from './pending.ts'
import type { NavigateOptions } from './router.ts'
import { sessionsClient } from '../../../modules/sessions/client/index.tsx'
import { inboxClient } from '../../../modules/inbox/client/index.tsx'
import { tasksClient } from '../../../modules/tasks/client/index.tsx'
import { mockupsClient } from '../../../modules/mockups/client/index.tsx'
import { jobsClient } from '../../../modules/jobs/client/index.tsx'
import { projectsClient } from '../../../modules/projects/client/index.tsx'

export interface ModuleViewProps {
  /** This module on the screen's host: every call of the screen goes there (design D12). */
  readonly api: ModuleApi
  /**
   * The host this screen is on, from `/h/<host>/`; `undefined` for the one serving the app (spec
   * 2026-10-07-dos-hosts, design D12).
   */
  readonly host: string | undefined
  /** This module on any host, for what CROSSES hosts from a screen. `undefined`: the serving host. */
  readonly apiOn: (host: string | undefined) => ModuleApi
  /** Every host, the serving one first; empty until `GET /hosts` first answers (`hosts.ts`). */
  readonly hosts: readonly HostView[]
  /**
   * The host this device last chose to launch on, in IndexedDB under its OWN key (`pending-db.ts`,
   * design D12): the name as stored, for the module to judge against `hosts`.
   */
  readonly launchHost: {
    readonly read: () => Promise<string | undefined>
    readonly write: (name: string) => Promise<void>
  }
  /**
   * What follows `/m/<id>/` in the path, `''` at the module's root. KEPT IN STEP WITH THE URL: when
   * the module navigates, or Back is pressed, the screen re-renders with the new value.
   *
   * This is NOT the open client edge of ADR-0005 — "a screen calling another module" — and does
   * not touch it: it tells a screen where it is.
   */
  readonly rest: string
  /**
   * The query the page LOADED with (`''` or `'?…'`), handed over once. The shell has already taken
   * it out of the address bar, before the first render, and it is `''` after the first navigation.
   * A module that needs a query value keeps it in memory; no query survives in the history.
   */
  readonly search: string
  /**
   * Change what follows `/m/<id>/`, without a reload. `replace` leaves no history entry; `host` a
   * name goes to that host, `null` to the serving one, and without the key it stays on this one.
   */
  readonly navigate: (rest: string, options?: NavigateOptions) => void
  /**
   * ANOTHER MODULE'S api, on a host (`undefined`: the serving one) — the client edge between modules
   * (spec 2026-10-14-tareas-kanban, design D9; ADR-0021). `undefined` when the serving server does not
   * have that module switched on. A contract, not a boundary: the page is one origin.
   */
  readonly peerModule: (id: string, host: string | undefined) => ModuleApi | undefined
  /**
   * Go to ANOTHER module's screen: `/m/<id>/<rest>`, or `/h/<host>/m/<id>/<rest>`. The options are
   * `navigate`'s: `host` a name goes there, `null` to the serving host, without it this screen's host.
   */
  readonly openModule: (id: string, rest: string, options?: NavigateOptions) => void
  readonly openDrawer: () => void
  /** The module's own overlay (a sheet), which Android's Back closes first. */
  readonly overlay: string | undefined
  readonly setOverlay: (name: string | undefined) => void
  /** This module's live pendings, and how many there are across all modules, for the ☰ badge. */
  readonly pending: readonly Pending[]
  readonly pendingTotal: number
  /** The module knows a pending is over — answered, refused, or its subject ended. */
  readonly resolvePending: (tag: string) => void
}

export interface ModuleDrawerProps {
  readonly api: ModuleApi
  /** ALWAYS `undefined`: the drawer belongs to the whole app, not to a host (design D12). */
  readonly host: string | undefined
  readonly apiOn: (host: string | undefined) => ModuleApi
  readonly hosts: readonly HostView[]
  readonly rest: string
  /**
   * Navigates within the module and closes the drawer. Without the `host` key it goes to the
   * SERVING host — the drawer has no host of its own to stay on.
   */
  readonly navigate: (rest: string, options?: { readonly host?: string | null }) => void
  readonly pending: readonly Pending[]
}

export interface ModuleClient {
  readonly id: string
  readonly View: ComponentType<ModuleViewProps>
  /** What the module adds to the drawer. Without it, the module only appears in the drawer's foot. */
  readonly Drawer?: ComponentType<ModuleDrawerProps>
  /**
   * `true` when the View draws its own `.topbar`, with a ☰ that calls `openDrawer`. Otherwise the
   * shell draws a fallback bar above it, so that NO screen leaves the drawer unreachable.
   */
  readonly ownsTopBar?: boolean
  /**
   * What the module puts in Settings: one row per entry, leading to `/m/<id>/<rest>` (spec
   * 2026-09-30). Settings is the shell's page; a module only names where its own screens are.
   */
  readonly settings?: readonly ModuleSetting[]
}

export interface ModuleSetting {
  readonly label: string
  readonly description?: string
  /** A glyph name, resolved like `nav.icon`. */
  readonly icon?: string
  /** Where the row leads, inside the module: what follows `/m/<id>/`. */
  readonly rest: string
}

/** `modules/example` is a template to copy, not a bundled module: its screen is not here either. */
export const CLIENTS: readonly ModuleClient[] = [sessionsClient, inboxClient, tasksClient, mockupsClient, jobsClient, projectsClient]

export function clientFor(id: string): ModuleClient | undefined {
  return CLIENTS.find((client) => client.id === id)
}
