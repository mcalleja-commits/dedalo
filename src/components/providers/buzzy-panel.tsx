"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Circle, Loader2 } from "lucide-react";

interface BuzzyStatus {
  connected: boolean;
  account?: string;
}

export function BuzzyPanel() {
  const [status, setStatus] = useState<BuzzyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [disconnecting, setDisconnecting] = useState(false);

  useEffect(() => {
    loadStatus();
  }, []);

  async function loadStatus() {
    setLoading(true);
    try {
      const res = await fetch("/api/providers/buzzy/status");
      const data = await res.json();
      setStatus(data);
    } catch (err) {
      console.error("Error loading Buzzy status:", err);
    } finally {
      setLoading(false);
    }
  }

  async function handleDisconnect() {
    if (!confirm("¿Desconectar Buzzy? Tendrás que volver a autorizar la conexión.")) return;

    setDisconnecting(true);
    try {
      await fetch("/api/providers/buzzy/disconnect", { method: "POST" });
      await loadStatus();
    } catch (err) {
      console.error("Error disconnecting Buzzy:", err);
    } finally {
      setDisconnecting(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-card p-6">
        <div className="flex items-center gap-3">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">Cargando...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card p-6">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            {status?.connected ? (
              <CheckCircle2 className="size-5 text-green-500" />
            ) : (
              <Circle className="size-5 text-muted-foreground" />
            )}
            <h3 className="font-semibold">Buzzy</h3>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {status?.connected
              ? `Conectado${status.account ? ` como ${status.account}` : ""}`
              : "Sin conectar"}
          </p>
        </div>
        <div>
          {status?.connected ? (
            <Button
              variant="outline"
              size="sm"
              onClick={handleDisconnect}
              disabled={disconnecting}
            >
              {disconnecting ? <Loader2 className="size-4 animate-spin" /> : "Desconectar"}
            </Button>
          ) : (
            <a href="/api/providers/buzzy/auth">
              <Button size="sm">Conectar Buzzy</Button>
            </a>
          )}
        </div>
      </div>
      {!status?.connected && (
        <p className="mt-4 text-xs text-muted-foreground">
          Conecta tu cuenta de Buzzy para generar imágenes, vídeos y audio con sus modelos de IA.
        </p>
      )}
    </div>
  );
}
