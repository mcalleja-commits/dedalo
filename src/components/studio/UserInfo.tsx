"use client";

import { useEffect, useState } from "react";
import { LogOut, User } from "lucide-react";

interface AuthInfo {
  puerta: boolean;
  acceso: string | null;
  sesion: {
    nombre: string;
    correo: string;
    login: string;
  } | null;
}

/**
 * Componente discreto que muestra el usuario actual (si hay sesión)
 * y un enlace de salir cuando la puerta corpauth está activa.
 */
export function UserInfo() {
  const [authInfo, setAuthInfo] = useState<AuthInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/auth/yo")
      .then((res) => res.json())
      .then((data: AuthInfo) => {
        setAuthInfo(data);
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
      });
  }, []);

  // No mostrar nada mientras carga
  if (loading) return null;

  // Si la puerta está inactiva, no mostrar nada
  if (!authInfo?.puerta) return null;

  return (
    <div className="flex items-center gap-2 border-l border-border pl-4 text-xs text-muted-foreground">
      {authInfo.sesion ? (
        <>
          <div className="flex items-center gap-1.5">
            <User className="size-3.5" />
            <span className="max-w-[120px] truncate" title={authInfo.sesion.nombre}>
              {authInfo.sesion.nombre.split(' ')[0]}
            </span>
          </div>
          <a
            href="/api/auth/salir"
            className="flex items-center gap-1 rounded px-2 py-1 text-muted-foreground transition hover:bg-card hover:text-foreground"
            title="Salir"
          >
            <LogOut className="size-3.5" />
            <span className="text-xs">Salir</span>
          </a>
        </>
      ) : (
        <a
          href="/api/auth/entrar"
          className="text-xs text-primary hover:underline"
        >
          Entrar
        </a>
      )}
    </div>
  );
}
