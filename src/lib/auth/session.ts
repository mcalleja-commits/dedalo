/**
 * Sistema de sesión propio de DEDALO
 *
 * Cookie `dedalo_sesion`, httpOnly, firmada con JWT (HS256) usando jose.
 * Payload: { correo, nombre, login, id, exp }
 */

import { SignJWT, jwtVerify } from 'jose'
import { cookies } from 'next/headers'

export interface Persona {
  correo: string
  nombre: string
  login: string
  id: string
}

interface SessionPayload extends Persona {
  exp: number
}

const COOKIE_NAME = 'dedalo_sesion'

/**
 * Obtiene el secret de sesión desde env (obligatorio)
 */
function getSecret(): Uint8Array {
  const secret = process.env.DEDALO_SESSION_SECRET
  if (!secret) {
    throw new Error('DEDALO_SESSION_SECRET no está configurado')
  }
  return new TextEncoder().encode(secret)
}

/**
 * Crea una cookie de sesión firmada con JWT
 * @param persona - datos del usuario
 * @param horas - duración en horas (1-336)
 * @returns objeto con cookie y maxAge para Set-Cookie
 */
export async function createSessionCookie(
  persona: Persona,
  horas: number
): Promise<{ value: string; maxAge: number }> {
  const expSeconds = Math.floor(Date.now() / 1000) + horas * 3600
  const maxAge = horas * 3600

  const token = await new SignJWT({
    correo: persona.correo,
    nombre: persona.nombre,
    login: persona.login,
    id: persona.id,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(expSeconds)
    .sign(getSecret())

  return {
    value: token,
    maxAge,
  }
}

/**
 * Lee y verifica la sesión de una request
 * @param cookiesStore - cookies de la request (de next/headers cookies())
 * @returns Persona si la sesión es válida, null si no
 */
export async function readSession(
  cookiesStore: Awaited<ReturnType<typeof cookies>>
): Promise<Persona | null> {
  const cookieValue = cookiesStore.get(COOKIE_NAME)?.value
  if (!cookieValue) return null

  try {
    const { payload } = await jwtVerify<SessionPayload>(
      cookieValue,
      getSecret()
    )

    // JWT ya valida exp automáticamente
    return {
      correo: payload.correo,
      nombre: payload.nombre,
      login: payload.login,
      id: payload.id,
    }
  } catch (err) {
    // Token inválido o expirado
    return null
  }
}

/**
 * Borra la cookie de sesión
 * @param cookiesStore - cookies de la response (de next/headers cookies())
 */
export async function clearSessionCookie(
  cookiesStore: Awaited<ReturnType<typeof cookies>>
): Promise<void> {
  cookiesStore.delete(COOKIE_NAME)
}

/**
 * Establece la cookie de sesión en la response
 * @param cookiesStore - cookies de la response (de next/headers cookies())
 * @param persona - datos del usuario
 * @param horas - duración en horas
 */
export async function setSessionCookie(
  cookiesStore: Awaited<ReturnType<typeof cookies>>,
  persona: Persona,
  horas: number
): Promise<void> {
  const { value, maxAge } = await createSessionCookie(persona, horas)

  // Detectar si estamos en localhost
  const isLocalhost =
    process.env.NODE_ENV === 'development' ||
    process.env.DEDALO_BASE_URL?.includes('localhost')

  cookiesStore.set(COOKIE_NAME, value, {
    httpOnly: true,
    secure: !isLocalhost,
    sameSite: 'lax',
    path: '/',
    maxAge,
  })
}

/**
 * Helper server-side que lee la sesión de la request actual y devuelve el actor.
 * Útil para trazabilidad (created_by, updated_by).
 *
 * IMPORTANTE: Este helper es para server components y route handlers.
 * No se puede usar en el proxy (edge) porque cookies() no está disponible en edge runtime.
 *
 * @returns { correo, login, nombre } | null
 */
export async function getActor(): Promise<{
  correo: string
  login: string
  nombre: string
} | null> {
  const cookiesStore = await cookies()
  const persona = await readSession(cookiesStore)

  if (!persona) return null

  return {
    correo: persona.correo,
    login: persona.login,
    nombre: persona.nombre,
  }
}
