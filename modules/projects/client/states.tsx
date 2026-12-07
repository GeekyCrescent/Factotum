/** Loading and failure, shared by the list and the detail (criterion 32): never a blank screen. */

import type { Load } from './use-projects.ts'
import { COPY } from './copy.ts'

export function LoadState({ load, retry }: { readonly load: Load; readonly retry: () => void }) {
  if (load.kind === 'loading') {
    return (
      <p class="p-loading dim-2" role="status">
        {COPY.loading}
      </p>
    )
  }
  if (load.kind === 'error') {
    return (
      <div class="notice err" role="alert">
        <div class="head">{COPY.loadError}</div>
        <p>{load.message}</p>
        <div class="acts">
          <button type="button" class="btn sm" onClick={retry}>
            {COPY.retry}
          </button>
        </div>
      </div>
    )
  }
  return null
}
