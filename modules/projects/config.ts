/**
 * The `projects` block of the config (spec 2026-12-07-pestana-proyectos, design D1).
 *
 * The module only READS its fragment, so zod dropping unknown keys is harmless here. Nothing here
 * throws or touches the disk: `vault` is expanded and checked in `start()`, where a mistake switches
 * the module off with its reason and leaves the daemon running (ADR-0004).
 */

import { z } from 'zod'

export const projectsConfigSchema = z.object({
  /** The vault folder of THIS host, absolute or `~/…`. No default: it is the owner's, and the repo is public. */
  vault: z.string().min(1).optional(),
  /** The folder of project hubs, one name inside the vault. */
  projectsDir: z
    .string()
    .regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/, 'projectsDir is one folder name inside the vault, like "01-projects"')
    .default('01-projects'),
  /** The vault's name in Obsidian, for `obsidian://`. Default: the vault folder's name. */
  obsidianVault: z.string().min(1).optional(),
})

export type ProjectsConfig = z.infer<typeof projectsConfigSchema>
