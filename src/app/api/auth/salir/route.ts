/**
 * GET /api/auth/salir
 *
 * Borra la cookie de sesión local y redirige:
 * - Si la puerta está activa: a corpauth /auth/logout?redirect_to=BASE/studio
 * - Si la puerta está inactiva: directamente a /studio
 */

import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { getAccesoConfig } from '@/lib/auth/config'
import { clearSessionCookie } from '@/lib/auth/session'

export const runtime = 'nodejs'

/**
 * Obtiene la URL base de DEDALO
 */
function getBaseUrl(request: NextRequest): string {
  if (process.env.DEDALO_BASE_URL) {
    return process.env.DEDALO_BASE_URL
  }

  const protocol = request.headers.get('x-forwarded-proto') || 'http'
  const host = request.headers.get('host') || 'localhost:3000'
  return `${protocol}://${host}`
}

export async function GET(request: NextRequest) {
  // Borrar cookie de sesión
  const cookiesStore = await cookies()
  await clearSessionCookie(cookiesStore)

  const configState = getAccesoConfig()

  // Si la puerta está inactiva, redirigir directo a /studio
  if (configState.estado === 'inactiva') {
    return NextResponse.redirect(new URL('/studio', request.url))
  }

  // Si la puerta está activa, redirigir a corpauth logout
  if (configState.estado === 'valida') {
    const baseUrl = getBaseUrl(request)
    const redirectTo = `${baseUrl}/studio`
    const corpauthLogoutUrl = `${configState.config.corpauth}/auth/logout?redirect_to=${encodeURIComponent(redirectTo)}`

    return NextResponse.redirect(corpauthLogoutUrl)
  }

  // Si la config es inválida, aun así borrar sesión y volver a /studio
  return NextResponse.redirect(new URL('/studio', request.url))
}
