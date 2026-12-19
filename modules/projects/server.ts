/**
 * The «Proyectos» tab (spec 2026-12-07-pestana-proyectos): the hubs of this host's vault, read on
 * every request and turned into timelines. READ ONLY — Obsidian is the only source (the contract,
 * 2026-12-04-linea-del-tiempo).
 *
 * Nothing comes from the composition root, so it is in `BUNDLED`. Inside it is a factory all the
 * same, because `routes` is asked for at step 8 and the vault is only known after `start` (step 12):
 * the two meet in a holder, as in `inbox`. `routes` composes functions and cannot throw.
 */

import { realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { FactotumModule, ModuleContext, ModuleResponse } from '@factotum/core'
import { projectsConfigSchema, type ProjectsConfig } from './config.ts'
import { CASE_INSENSITIVE, expandHome, inside } from './paths.ts'
import type { ProjectsView } from './types.ts'
import { readProjects, type VaultPaths } from './vault.ts'

/** The hubs change under the owner's hands: never cached, on the device or in between. */
const NO_STORE: Readonly<Record<string, string>> = { 'cache-control': 'no-store' }
const REMEDY = 'set it to this host\'s vault folder, like "~/Ferro/Obsidian/Personal"'

interface Ready extends VaultPaths {
  readonly obsidianVault: string
}

interface Holder {
  ready?: Ready
  warn?: (message: string) => void
}

export interface ProjectsModuleOptions {
  /** Where `~/` points. A test's own folder; the user's home otherwise. */
  readonly home?: string
}

function error(status: number, code: string, message: string): ModuleResponse {
  return { status, headers: NO_STORE, body: { error: { code, message } } }
}

async function isFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** The config, checked against the disk. Throws a reason that names the key and the remedy (criterion 2). */
async function resolve(config: ProjectsConfig, home: string): Promise<Ready> {
  if (config.vault === undefined) throw new Error(`modules.projects.vault is missing: ${REMEDY}`)
  const expanded = expandHome(config.vault, home)
  if (expanded === null || !expanded.startsWith('/')) throw new Error(`modules.projects.vault must be absolute or start with ~/: ${REMEDY}`)
  let vaultReal: string
  try {
    vaultReal = await realpath(expanded)
  } catch {
    throw new Error(`modules.projects.vault could not be opened: ${REMEDY}`)
  }
  const projectsReal = await realpath(join(vaultReal, config.projectsDir)).catch(() => join(vaultReal, config.projectsDir))
  if (!inside(vaultReal, projectsReal, CASE_INSENSITIVE) || !(await isFolder(projectsReal))) {
    throw new Error(`modules.projects.vault has no folder ${config.projectsDir}: ${REMEDY}, or set modules.projects.projectsDir`)
  }
  return { vaultReal, projectsReal, projectsDir: config.projectsDir, obsidianVault: config.obsidianVault ?? basename(vaultReal) }
}

export function createProjectsModule(options: ProjectsModuleOptions = {}): FactotumModule<ProjectsConfig> {
  const holder: Holder = {}
  const home = options.home ?? homedir()

  return {
    id: 'projects',
    configSchema: projectsConfigSchema,
    nav: { label: 'Proyectos', icon: 'folder-simple', order: 4 },

    routes: () => ({
      'GET /projects': async (): Promise<ModuleResponse> => {
        const ready = holder.ready
        if (ready === undefined) return error(503, 'starting', 'los proyectos todavía no están listos')
        try {
          const projects = await readProjects(holder.warn === undefined ? ready : { ...ready, warn: holder.warn })
          const view: ProjectsView = { obsidianVault: ready.obsidianVault, projects }
          return { status: 200, headers: NO_STORE, body: view }
        } catch (failure) {
          holder.warn?.(`the projects folder could not be read (${failure instanceof Error ? failure.message : String(failure)})`)
          return error(500, 'module-error', 'no se pudo leer la carpeta de proyectos')
        }
      },
    }),

    start: async (ctx: ModuleContext<ProjectsConfig>) => {
      try {
        holder.ready = await resolve(ctx.config, home)
        holder.warn = (message) => ctx.log.warn(message)
      } catch (failure) {
        // The kernel keeps a failed start's reason but does not log it (as `inbox` notes): said here.
        const reason = failure instanceof Error ? failure.message : String(failure)
        ctx.log.error(`projects is off: ${reason}`)
        throw failure
      }
      ctx.log.info(`reading project hubs from ${holder.ready.projectsReal}`)
      return {
        stop: () => {
          delete holder.ready
        },
      }
    },
  }
}

export const projectsModule = createProjectsModule()
