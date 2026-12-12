/**
 * Configuración de acceso con corpauth (SSO de Telecoming)
 *
 * Lee de DEDALO_ACCESO (JSON string) o DEDALO_ACCESO_CONF (ruta a fichero).
 * Si no hay config o puerta='no' → null (app abierta).
 * Config inválida → estado "inválida" para fail-closed (503 en middleware/routes).
 */

import { readFileSync } from 'fs'
import { z } from 'zod'

const ConfigSchema = z.object({
  puerta: z.enum(['corpauth', 'no']),
  acceso: z.enum(['abierto', 'corpauth', 'propio']),
  aplicacion: z.string().min(1),
  corpauth: z.string().url(),
  personas: z.array(z.string().email()),
  horas: z.number().int().min(1).max(336).default(12),
  sin_sesion: z.array(z.string()),
})

export type AccesoConfig = z.infer<typeof ConfigSchema>

type ConfigState =
  | { estado: 'inactiva' } // puerta desactivada
  | { estado: 'valida'; config: AccesoConfig }
  | { estado: 'invalida'; error: string } // fail-closed

let cachedState: ConfigState | null = null

/**
 * Lee y valida la configuración de acceso.
 * - null = puerta desactivada (app abierta)
 * - { estado: 'invalida' } = error en config (fail-closed, corta con 503)
 * - { estado: 'valida', config } = config válida
 */
export function getAccesoConfig(): ConfigState {
  if (cachedState) return cachedState

  try {
    // Intentar leer de variable de entorno o fichero
    let configData: string | null = null

    if (process.env.DEDALO_ACCESO) {
      configData = process.env.DEDALO_ACCESO
    } else if (process.env.DEDALO_ACCESO_CONF) {
      try {
        configData = readFileSync(process.env.DEDALO_ACCESO_CONF, 'utf-8')
      } catch (err) {
        cachedState = {
          estado: 'invalida',
          error: `No se puede leer DEDALO_ACCESO_CONF: ${err}`,
        }
        return cachedState
      }
    }

    // Si no hay config, puerta inactiva
    if (!configData) {
      cachedState = { estado: 'inactiva' }
      return cachedState
    }

    // Parsear y validar
    const parsed = JSON.parse(configData)
    const config = ConfigSchema.parse(parsed)

    // Si puerta='no', inactiva
    if (config.puerta === 'no') {
      cachedState = { estado: 'inactiva' }
      return cachedState
    }

    // Puerta activa, guardar config válida
    cachedState = { estado: 'valida', config }
    return cachedState
  } catch (err) {
    // Error de parseo o validación
    cachedState = {
      estado: 'invalida',
      error: err instanceof Error ? err.message : String(err),
    }
    return cachedState
  }
}

/**
 * Helper para saber si la puerta está activa sin cargar ficheros (para edge/proxy)
 * Solo mira env vars.
 */
export function isPuertaActiva(): boolean {
  // Si hay variables de config, asumimos que puede estar activa
  // (el proxy no puede leer ficheros, así que confiamos en que si hay DEDALO_ACCESO
  // o DEDALO_ACCESO_CONF, la puerta está configurada)
  return !!(process.env.DEDALO_ACCESO || process.env.DEDALO_ACCESO_CONF)
}

/**
 * Valida si un correo tiene acceso según la política.
 * @param correo - correo del usuario (ya normalizado a minúsculas)
 * @param config - configuración de acceso
 * @param accessFromCorpauth - el valor de `access` de la respuesta de corpauth (opcional)
 * @returns { ok: boolean, razon?: string }
 */
export function validarAcceso(
  correo: string,
  config: AccesoConfig,
  accessFromCorpauth?: boolean
): { ok: boolean; razon?: string } {
  switch (config.acceso) {
    case 'abierto':
      // Cualquier correo corporativo válido entra
      return { ok: true }

    case 'propio':
      // Solo si está en la lista personas
      if (config.personas.includes(correo)) {
        return { ok: true }
      }
      return { ok: false, razon: 'correo no autorizado en la lista' }

    case 'corpauth':
      // Requiere que corpauth devuelva access=true
      if (accessFromCorpauth === undefined) {
        return {
          ok: false,
          razon: 'corpauth no soporta ?app, avisa a Sistemas',
        }
      }
      if (accessFromCorpauth !== true) {
        return { ok: false, razon: 'sin acceso según corpauth' }
      }
      return { ok: true }

    default:
      return { ok: false, razon: 'política de acceso desconocida' }
  }
}
