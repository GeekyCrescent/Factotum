/** A folded block with its toggle; the content is drawn only when open. */

import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'

export function Fold({
  closedLabel,
  openLabel,
  children,
}: {
  readonly closedLabel: string
  readonly openLabel: string
  readonly children: ComponentChildren
}) {
  const [isOpen, setIsOpen] = useState(false)
  return (
    <div class="p-fold">
      <button type="button" class="p-fold-btn" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)}>
        {isOpen ? openLabel : closedLabel}
      </button>
      {isOpen ? <div class="p-fold-body">{children}</div> : null}
    </div>
  )
}
