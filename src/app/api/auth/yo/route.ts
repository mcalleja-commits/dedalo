/**
 * GET /api/auth/yo
 *
 * Devuelve información sobre la sesión actual y el estado de la puerta.
 * { puerta: boolean, acceso: string|null, sesion: {nombre, correo, login}|null }
 *
 * NUNCA devuelve el token.
 */

import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getAccesoConfig } from '@/lib/auth/config'
import { readSession } from '@/lib/auth/session'

export const runtime = 'nodejs'

export async function GET() {
  const configState = getAccesoConfig()

  // Determinar si la puerta está activa
  const puerta =
    configState.estado === 'valida' || configState.estado === 'invalida'

  // Leer política de acceso (solo si está activa y válida)
  const acceso =
    configState.estado === 'valida' ? configState.config.acceso : null

  // Leer sesión actual
  const cookiesStore = await cookies()
  const persona = await readSession(cookiesStore)

  const sesion = persona
    ? {
        nombre: persona.nombre,
        correo: persona.correo,
        login: persona.login,
      }
    : null

  return NextResponse.json({
    puerta,
    acceso,
    sesion,
  })
}
