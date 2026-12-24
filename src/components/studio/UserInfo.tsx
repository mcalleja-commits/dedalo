"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FolderOpen, LogIn, LogOut } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

interface AuthInfo {
  puerta: boolean;
  acceso: string | null;
  sesion: {
    nombre: string;
    correo: string;
    login: string;
  } | null;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

const MENU_ITEM =
  "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm text-foreground/90 transition hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none [&_svg]:size-4 [&_svg]:text-muted-foreground";

/**
 * Menú del usuario en la cabecera: avatar con sus iniciales y, al pulsarlo, nombre, correo, «Mis
 * creaciones» y «Cerrar sesión». Con la puerta corpauth activa y sin sesión, un botón «Entrar».
 * Sin puerta (instalación local) no se muestra nada.
 */
export function UserInfo() {
  const [authInfo, setAuthInfo] = useState<AuthInfo | null>(null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/yo")
      .then((res) => res.json())
      .then((data: AuthInfo) => alive && setAuthInfo(data))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!authInfo?.puerta) return null;

  if (!authInfo.sesion) {
    return (
      <a href="/api/auth/entrar" className={buttonVariants({ variant: "outline", size: "sm" })}>
        <LogIn /> Entrar
      </a>
    );
  }

  const { nombre, correo } = authInfo.sesion;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Tu cuenta: ${nombre}`}
        title={nombre}
        className="flex size-8 items-center justify-center rounded-full border border-border bg-surface-2 text-xs font-semibold text-foreground transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {initials(nombre)}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1.5 shadow-2xl animate-in fade-in slide-in-from-top-1 duration-150"
        >
          <div className="flex items-center gap-3 px-2.5 py-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">{initials(nombre)}</span>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-foreground">{nombre}</div>
              <div className="truncate text-xs text-muted-foreground">{correo}</div>
            </div>
          </div>
          <div className="my-1 h-px bg-border" />
          <Link role="menuitem" href="/studio" className={MENU_ITEM} onClick={() => setOpen(false)}>
            <FolderOpen /> Mis creaciones
          </Link>
          <a role="menuitem" href="/api/auth/salir" className={MENU_ITEM}>
            <LogOut /> Cerrar sesión
          </a>
        </div>
      )}
    </div>
  );
}
