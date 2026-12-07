/**
 * Every word of the «Proyectos» screen, in one place (requirements S7). Spanish, like the hub format it
 * reads; the rest of the app is English, and that is declared debt. No «—» in what anyone reads
 * (spec 2026-09-18, criterion 41): `model.test.ts` checks this file.
 */

export const COPY = {
  title: 'Proyectos',
  back: '‹ Proyectos',
  loading: 'Leyendo los hubs…',
  loadError: 'No se pudieron leer los proyectos',
  retry: 'Reintentar',
  empty: 'No hay proyectos activos en el vault.',
  emptyFilter: 'Ningún proyecto en esta área.',
  done: 'Hecho',
  notFoundTitle: 'Ese proyecto no está en el vault',
  notFoundBody: 'Puede que lo hayan archivado o renombrado.',
  now: 'Ahora',
  staleNow: 'Lo dejaste en',
  retomo: 'Dónde retomo',
  state: 'Estado',
  problem: 'Problema',
  unregisteredRow: 'Sin registrar: el hub no dice dónde va.',
  emptyTimeline: 'Línea del tiempo vacía.',
  waitingOnly: 'Nada tuyo: este frente espera a otros.',
  unformatted: 'sin formato',
  unformattedTitle: 'Este hub todavía no tiene línea del tiempo',
  unformattedBody: 'Mientras lo conviertes, esto es lo que dice su bloque Estado.',
  unregisteredTitle: 'Sin registrar',
  unregisteredBody: 'El hub no dice qué se hizo ni qué sigue. Nada que enseñar sin inventarlo.',
  noRetomo: 'no lo dice.',
  blocked: 'Bloqueado por',
  blockedPill: 'Bloqueado',
  earlier: (n: number): string => `Ver lo anterior · ${n}`,
  hideEarlier: 'Ocultar lo anterior',
  pending: 'Pendientes',
  roadmap: (n: number): string => `Hoja de ruta · ${n}`,
  undated: 'Sin fecha',
  openInObsidian: 'Abrir en Obsidian',
  noName: 'Sin nombre',
  waitingEmpty: 'Nadie te debe nada en los hubs con línea del tiempo.',
  fronts: 'Frente',
  filters: 'Filtrar proyectos',
  today: 'hoy',
  yesterday: 'ayer',
  daysAgo: (n: number): string => `hace ${n} días`,
  stale: (n: number): string => `parado · ${n} días`,
  unregistered: 'sin registrar',
  moreFronts: (n: number): string => `+${n} ${n === 1 ? 'frente' : 'frentes'}`,
} as const

export const AREA_LABEL = { trabajo: 'Trabajo', uni: 'Uni', personal: 'Personal' } as const

export const FILTERS = [
  { id: 'todas', label: 'Todas' },
  { id: 'trabajo', label: 'Trabajo' },
  { id: 'uni', label: 'Uni' },
  { id: 'personal', label: 'Personal' },
  { id: 'espera', label: 'En espera' },
] as const
