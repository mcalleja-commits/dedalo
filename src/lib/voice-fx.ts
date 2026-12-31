/**
 * Efecto de voz de UNA frase: cuando en una escena alguien habla por radio, teléfono, walkie, megáfono,
 * interfono o se le oye a través de una pared. Es de la FRASE, nunca de la voz del personaje: su muestra
 * (`Character.voice`) es siempre limpia, de estudio (ver `voice-design.ts`, 24-12-2026).
 *
 * - En el CLIP (diálogo que genera el modelo de vídeo): el compilador lo pide en la frase
 *   (`voiceFxPhrase`), solo para esa línea.
 * - En el MONTAJE (voz en off / narración TTS): el render aplica un filtro FFmpeg (`voiceFxFilter`).
 */

export const VOICE_FX = ["radio", "phone", "walkie", "megaphone", "intercom", "muffled"] as const;
export type VoiceFx = (typeof VOICE_FX)[number];

export function isVoiceFx(v: unknown): v is VoiceFx {
  return typeof v === "string" && (VOICE_FX as readonly string[]).includes(v);
}

/** Etiqueta para la interfaz (castellano llano). */
export const VOICE_FX_LABEL: Record<VoiceFx, string> = {
  radio: "Por radio",
  phone: "Por teléfono",
  walkie: "Por walkie",
  megaphone: "Por megáfono",
  intercom: "Por interfono",
  muffled: "A través de una pared",
};

/** Cómo se oye, para el prompt del modelo de vídeo (EN INGLÉS), solo para esa frase. */
const PHRASE: Record<VoiceFx, string> = {
  radio: "heard over a two-way radio: thin, band-limited, slightly crackly radio sound",
  phone: "heard over the phone: thin, narrow telephone sound",
  walkie: "heard through a walkie-talkie: thin, compressed sound with a little static",
  megaphone: "through a megaphone: loud, harsh, slightly distorted",
  intercom: "through an intercom speaker: thin and boxy",
  muffled: "muffled through a wall or a closed door",
};

/** Sufijo del prompt para la frase (vacío si no hay efecto). La voz sigue siendo la del personaje. */
export function voiceFxPhrase(fx: VoiceFx | null | undefined): string {
  return fx && PHRASE[fx] ? ` (${PHRASE[fx]}; same voice of the speaker, only this line sounds like this)` : "";
}

/**
 * Cadena de filtros FFmpeg (audio) para la pista de voz del montaje. Paso de banda (lo que hace que suene
 * «por radio/teléfono»), compresión y, según el aparato, algo de saturación o eco. El nivel se vuelve a
 * medir DESPUÉS del filtro (el paso de banda baja la sonoridad).
 */
export function voiceFxFilter(fx: VoiceFx | null | undefined): string | null {
  switch (fx) {
    case "phone":
      return "highpass=f=300,lowpass=f=3400,acompressor=threshold=0.125:ratio=4:attack=5:release=60";
    case "radio":
      // Solo la voz (sin siseo ni chasquidos): el montaje usa `renderVoiceFx` (montage/voice-fx-render.ts), que los añade.
      return "highpass=f=320:p=2,highpass=f=320:p=2,lowpass=f=3000:p=2,lowpass=f=3000:p=2,equalizer=f=1600:t=q:w=1.1:g=6,volume=9dB,asoftclip=type=tanh,acompressor=threshold=0.15:ratio=5:attack=2:release=60:makeup=2";
    case "walkie":
      return "highpass=f=500,lowpass=f=2600,acompressor=threshold=0.08:ratio=8:attack=2:release=40,acrusher=bits=8:mode=log:aa=1:mix=0.35";
    case "megaphone":
      return "highpass=f=600,lowpass=f=4000,acompressor=threshold=0.1:ratio=8:attack=2:release=40,acrusher=bits=9:mode=log:aa=1:mix=0.3,aecho=0.8:0.5:40:0.25";
    case "intercom":
      return "highpass=f=450,lowpass=f=3200,equalizer=f=1200:t=q:w=1.2:g=4,acompressor=threshold=0.125:ratio=4";
    case "muffled":
      return "lowpass=f=700,equalizer=f=250:t=q:w=1:g=3";
    default:
      return null;
  }
}
