/**
 * The modules that ship with factotum, plus whatever `local.ts` adds.
 *
 * This barrel is imported by `packages/cli`, NEVER by `packages/kernel`. The kernel
 * receives the list through `boot({ modules })` and so never knows a module by name —
 * which is what makes `grep -rn 'example' packages/kernel/src` come back empty.
 */

import type { AnyModule } from '@factotum/core'
import { LOCAL } from './local.ts'
import { projectsModule } from './projects/server.ts'

/**
 * `modules/example/` is NOT here: it is the template `docs/writing-a-module.md` tells you to copy,
 * kept compiling and tested, and never loaded (2026-09-30). The daemon ships with `sessions` alone,
 * which the composition root appends because it is built by a factory.
 */
export const BUNDLED: readonly AnyModule[] = [
  // The «Proyectos» tab (spec 2026-12-07-pestana-proyectos): reads the vault, needs nothing from the root.
  projectsModule,
]

export const ALL_MODULES: readonly AnyModule[] = [...BUNDLED, ...LOCAL]

export { LOCAL }

/**
 * A module built by a FACTORY, exported beside the instances.
 *
 * It is not in `BUNDLED` because it cannot be: it needs two things only the
 * composition root has — the engine, and a way to ask where this daemon ended up
 * listening. So `packages/cli` calls this and appends the result to the list it passes
 * to `boot`. The kernel never learns that anything different happened.
 *
 * `local.ts` is deliberately NOT converted to factories by this. Somebody adding their
 * own module should not have to pay for a pattern one bundled module needed.
 */
export { sessionsModule } from './sessions/server.ts'
export type { SessionsModuleOptions } from './sessions/server.ts'
// What `factotum site list` and `doctor` read, and the root the composition root checks against the
// kernel's layout (spec 2026-09-29, D1). The CLI READS the registry; only the daemon writes it.
export { factotumRootOf, readRegistry, registryFile } from './sessions/registry.ts'
export type { RegistryRead } from './sessions/registry.ts'
export type {
  CreateEngine,
  EngineSetup,
  EngineSetupView,
  EventPage,
  LaunchInput,
  LaunchResult,
  SessionEngine,
  SessionEvent,
  SessionPage,
  SessionState,
  SessionSummary,
} from './sessions/types.ts'
export { INVOKABLE_NAME, MODEL_NAME, sessionsConfigSchema } from './sessions/config.ts'

/**
 * The mail digest (spec 2026-10-05-bandeja-resumida): a factory too, for the same reason as
 * `sessionsModule` — what reads mail and launches `claude` lives in a workspace package only the
 * composition root may import, and is handed in.
 */
export { inboxModule } from './inbox/server.ts'
export type { CreateInbox, Digest, DigestSummary, Inbox, InboxSetup, InboxStatus } from './inbox/types.ts'
export type { SessionsConfig } from './sessions/config.ts'

/**
 * The task board (spec 2026-10-14-tareas-kanban): a factory as well, and it also takes the LINK the
 * composition root creates, which `sessions` will read for `create_task` (design D1).
 */
export { tasksModule } from './tasks/server.ts'
export type { TasksModuleOptions } from './tasks/server.ts'
export type { BoardView, CreateTasks, Task, Tasks, TasksLink, TasksSetup } from './tasks/types.ts'

/**
 * Mockups (spec 2026-11-12-maquetas): a factory and a link, the arrangement of `tasks`. Its family,
 * `submit_stage`, is the second one `sessions` reads on every `tools/list` (design D1).
 */
export { mockupsModule } from './mockups/server.ts'
export type { CreateMockups, Mockups, MockupsLink } from './mockups/types.ts'

/**
 * Job applications (spec 2026-11-12-postulaciones, design D1, D13): a factory, like `inboxModule` —
 * the store, the queue and the sender live in `@factotum/jobs`, which only the composition root may
 * import, and are handed in as `createJobs`.
 */
export { jobsModule } from './jobs/server.ts'
export type { CreateJobs, CreateJobsResult, Jobs, JobsSetup } from './jobs/types.ts'
