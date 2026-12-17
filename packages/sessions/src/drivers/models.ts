/**
 * Model and effort names, translated for the driver (spec 2026-12-15-codex-como-motor, design D3).
 *
 * The configs speak Claude (`haiku`, `opus[1m]`, `high`). With Claude that is the identity. With Codex,
 * a name in `driver.models` becomes its Codex name; a CLAUDE alias with no mapping is refused, so no
 * call ever reaches the CLI with a name it would not know; any other name goes through as written
 * (criterion 15: the catalog can offer `gpt-…` directly). Efforts: mapped or refused (S5).
 *
 * Pure. Called by each package's factory over its whole config, and at launch over the chosen model.
 */

import type { DriverChoice } from '@factotum/core'

/** The names `claude --model` understands as its own: the aliases, `[1m]` variants, and full ids. */
export const CLAUDE_ALIASES = /^(haiku|sonnet|opus|fable|opusplan|default)(\[1m\])?$|^claude-/

export type ResolvedModel = { readonly ok: true; readonly model: string } | { readonly ok: false; readonly reason: string }

export function resolveModel(choice: DriverChoice, model: string): ResolvedModel {
  if (choice.name === 'claude') return { ok: true, model }
  const mapped = choice.models?.[model]
  if (mapped !== undefined) return { ok: true, model: mapped }
  if (CLAUDE_ALIASES.test(model)) {
    return { ok: false, reason: `${model} has no equivalent in driver.models for ${choice.name}` }
  }
  return { ok: true, model }
}

export type ResolvedEffort = { readonly ok: true; readonly effort?: string } | { readonly ok: false; readonly reason: string }

export function resolveEffort(choice: DriverChoice, effort: string | undefined): ResolvedEffort {
  if (effort === undefined) return { ok: true }
  if (choice.name === 'claude') return { ok: true, effort }
  const mapped = choice.efforts?.[effort]
  if (mapped !== undefined) return { ok: true, effort: mapped }
  return { ok: false, reason: `effort ${effort} has no equivalent in driver.efforts for ${choice.name}` }
}

/** One place a package calls the CLI with a model: its config path (for the message), model and effort. */
export interface ModelUse {
  readonly where: string
  readonly model: string
  readonly effort?: string | undefined
}

/**
 * Every use of a package's config, checked at once by its factory (design D3, criterion 14): the first
 * one that does not resolve is the reason the module degrades, naming where it is used. Pure.
 */
export function checkModels(choice: DriverChoice, uses: readonly ModelUse[]): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  for (const use of uses) {
    const model = resolveModel(choice, use.model)
    if (!model.ok) return { ok: false, reason: `${use.where}: ${model.reason}` }
    const effort = resolveEffort(choice, use.effort)
    if (!effort.ok) return { ok: false, reason: `${use.where}: ${effort.reason}` }
  }
  return { ok: true }
}
