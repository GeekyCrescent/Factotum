/**
 * What the shell hands this module, declared HERE, structurally — as `modules/inbox/client/contract.ts`
 * does. Nothing is imported from `apps/web`: the two meet where `apps/web/src/modules.ts` lists
 * `projectsClient`, and the typecheck there is the link.
 */

export interface Api {
  readonly get: <T>(path: string) => Promise<T>
}

export interface ViewProps {
  readonly api: Api
  /** What follows `/m/projects/`: `''` for the list, a project's slug for its timeline. */
  readonly rest: string
  readonly navigate: (rest: string, options?: { readonly replace?: boolean }) => void
}
