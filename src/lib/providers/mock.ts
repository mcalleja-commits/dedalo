/**
 * MockProvider: proveedor determinista que simula generación sin gasto real.
 * Usado cuando no hay credenciales de proveedores reales configuradas.
 *
 * Comportamiento:
 * - submit: devuelve un extId simulado
 * - primer poll: devuelve "running"
 * - segundo+ poll: devuelve "done" con URL placeholder y coste simulado
 *
 * Permite probar toda la cola/tick/polling/UI end-to-end en local sin credenciales.
 */

import type { VideoProvider, ImageProvider, AudioProvider, SubmitResult, PollResult, JobPayload, ProviderCapabilities } from "./types";

/** Estado interno de los jobs simulados. */
const mockJobs = new Map<string, { pollCount: number; kind: string }>();

function simulatedCost(job: JobPayload): number {
  // Simula coste: vídeo ~$0.08/s, imagen ~$0.075
  if (job.duration_seconds) return job.duration_seconds * 0.08;
  return 0.075;
}

function simulatedUrl(extId: string, kind: string): string {
  // URL placeholder (no renderiza nada real)
  return `https://dedalo-mock.example.com/${kind}/${extId}.${kind === "video" ? "mp4" : kind === "image" ? "png" : "mp3"}`;
}

export class MockVideoProvider implements VideoProvider {
  name = "mock-video";

  capabilities(): ProviderCapabilities {
    return {
      provider: "mock",
      display_name: "Mock Video Provider",
      models: [
        {
          model: "mock-video-model",
          display_name: "Mock Video Model",
          resolutions: ["480p", "768p", "1080p"],
          ratios: ["16:9", "9:16", "1:1"],
          durations: { min: 1, max: 30 },
          generation_modes: ["t2v", "i2v", "r2v", "first_last"],
          cost_per_second: 0.08,
          supports_audio: false,
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const extId = `mock-video-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    mockJobs.set(extId, { pollCount: 0, kind: "video" });
    return { extId, cost: simulatedCost(job) };
  }

  async poll(extId: string): Promise<PollResult> {
    const job = mockJobs.get(extId);
    if (!job) return { status: "failed", error: "Job desconocido (mock)" };

    job.pollCount += 1;

    // Primer poll: running; segundo+: done
    if (job.pollCount === 1) {
      return { status: "running" };
    }

    return {
      status: "done",
      url: simulatedUrl(extId, "video"),
      cost: 0.08 * 5, // simula 5s
    };
  }
}

export class MockImageProvider implements ImageProvider {
  name = "mock-image";

  capabilities(): ProviderCapabilities {
    return {
      provider: "mock",
      display_name: "Mock Image Provider",
      models: [
        {
          model: "mock-image-model",
          display_name: "Mock Image Model",
          resolutions: ["512x512", "768x768", "1024x1024"],
          ratios: ["1:1", "16:9", "9:16"],
          durations: { min: 0, max: 0 }, // imagen sin duración
          generation_modes: ["t2v"], // imagen = t2v (texto a imagen)
          cost_per_second: 0.075,
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const extId = `mock-image-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    mockJobs.set(extId, { pollCount: 0, kind: "image" });
    return { extId, cost: 0.075 };
  }

  async poll(extId: string): Promise<PollResult> {
    const job = mockJobs.get(extId);
    if (!job) return { status: "failed", error: "Job desconocido (mock)" };

    job.pollCount += 1;

    if (job.pollCount === 1) {
      return { status: "running" };
    }

    return {
      status: "done",
      url: simulatedUrl(extId, "image"),
      cost: 0.075,
    };
  }
}

export class MockAudioProvider implements AudioProvider {
  name = "mock-audio";

  capabilities(): ProviderCapabilities {
    return {
      provider: "mock",
      display_name: "Mock Audio Provider",
      models: [
        {
          model: "mock-tts-model",
          display_name: "Mock TTS Model",
          resolutions: [],
          ratios: [],
          durations: { min: 1, max: 300 },
          generation_modes: ["t2v"], // TTS = texto a voz
          cost_per_second: 0.015,
        },
      ],
    };
  }

  async submit(job: JobPayload): Promise<SubmitResult> {
    const extId = `mock-audio-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    mockJobs.set(extId, { pollCount: 0, kind: "audio" });
    return { extId, cost: 0.05 };
  }

  async poll(extId: string): Promise<PollResult> {
    const job = mockJobs.get(extId);
    if (!job) return { status: "failed", error: "Job desconocido (mock)" };

    job.pollCount += 1;

    if (job.pollCount === 1) {
      return { status: "running" };
    }

    return {
      status: "done",
      url: simulatedUrl(extId, "audio"),
      cost: 0.05,
    };
  }
}
