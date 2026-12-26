/**
 * Textos de la interfaz del enlace para compartir (reproductor y página de idiomas), por idioma (25-12-2026).
 *
 * Son los idiomas de XTTS-v2 (los que se pueden doblar): en, es, fr, de, it, pt, pl, tr, ru, nl, cs, ar,
 * zh, ja, hu, ko, hi. Se busca por la etiqueta completa («pt-PT») y luego por la base («pt»); si no hay,
 * inglés. Los textos de la serie (título, sinopsis, opciones…) NO van aquí: salen de `localizeSeries`.
 */

export interface ShareUiStrings {
  /** Botón de inicio de un film interactivo. */
  start: string;
  /** Botón de inicio de una serie lineal; también «Ver · Français» en la página de idiomas. */
  watch: string;
  /** Rótulo del overlay de decisión. */
  choose: string;
  /** Botón al llegar a un final. */
  replay: string;
  /** Título del final cuando el episodio no tiene `ending_label` ni título. */
  end: string;
  /** Sufijo de la etiqueta del episodio cuando es un final («E7 · final»). */
  ending: string;
  /** Lema bajo la sinopsis (y descripción OpenGraph por defecto) de un film interactivo. */
  tagline: string;
  /** Lo mismo para una serie lineal. */
  taglineLinear: string;
  prevEpisode: string;
  nextEpisode: string;
  sound: string;
  fullscreen: string;
  subtitles: string;
  language: string;
  /** Encabezado de la página de idiomas (sin JS). */
  chooseLanguage: string;
  /** aria-label de la zona de toque sobre el vídeo. */
  playPause: string;
  madeWith: string;
}

const UI: Record<string, ShareUiStrings> = {
  en: {
    start: "Start",
    watch: "Watch",
    choose: "Choose",
    replay: "Watch again",
    end: "The End",
    ending: "ending",
    tagline: "Interactive microdrama. You decide what happens next.",
    taglineLinear: "A microdrama in short episodes.",
    prevEpisode: "Previous episode",
    nextEpisode: "Next episode",
    sound: "Sound",
    fullscreen: "Full screen",
    subtitles: "Subtitles",
    language: "Language",
    chooseLanguage: "Choose your language",
    playPause: "Play or pause",
    madeWith: "Made with Dedalo",
  },
  es: {
    start: "Empezar",
    watch: "Ver",
    choose: "Elige",
    replay: "Volver a ver",
    end: "Fin",
    ending: "final",
    tagline: "Microdrama interactivo. Tú decides cómo sigue la historia.",
    taglineLinear: "Microdrama en episodios cortos.",
    prevEpisode: "Capítulo anterior",
    nextEpisode: "Capítulo siguiente",
    sound: "Sonido",
    fullscreen: "Pantalla completa",
    subtitles: "Subtítulos",
    language: "Idioma",
    chooseLanguage: "Elige el idioma",
    playPause: "Reproducir o pausar",
    madeWith: "Hecho con Dedalo",
  },
  fr: {
    start: "Commencer",
    watch: "Regarder",
    choose: "Choisissez",
    replay: "Revoir",
    end: "Fin",
    ending: "fin",
    tagline: "Microdrame interactif. C'est vous qui décidez de la suite.",
    taglineLinear: "Un microdrame en épisodes courts.",
    prevEpisode: "Épisode précédent",
    nextEpisode: "Épisode suivant",
    sound: "Son",
    fullscreen: "Plein écran",
    subtitles: "Sous-titres",
    language: "Langue",
    chooseLanguage: "Choisissez votre langue",
    playPause: "Lecture ou pause",
    madeWith: "Réalisé avec Dedalo",
  },
  de: {
    start: "Starten",
    watch: "Ansehen",
    choose: "Wähle",
    replay: "Noch einmal ansehen",
    end: "Ende",
    ending: "Ende",
    tagline: "Interaktives Mikrodrama. Du entscheidest, wie die Geschichte weitergeht.",
    taglineLinear: "Ein Mikrodrama in kurzen Folgen.",
    prevEpisode: "Vorherige Folge",
    nextEpisode: "Nächste Folge",
    sound: "Ton",
    fullscreen: "Vollbild",
    subtitles: "Untertitel",
    language: "Sprache",
    chooseLanguage: "Sprache wählen",
    playPause: "Abspielen oder pausieren",
    madeWith: "Erstellt mit Dedalo",
  },
  it: {
    start: "Inizia",
    watch: "Guarda",
    choose: "Scegli",
    replay: "Guarda di nuovo",
    end: "Fine",
    ending: "finale",
    tagline: "Microdramma interattivo. Sei tu a decidere come continua la storia.",
    taglineLinear: "Un microdramma in brevi episodi.",
    prevEpisode: "Episodio precedente",
    nextEpisode: "Episodio successivo",
    sound: "Audio",
    fullscreen: "Schermo intero",
    subtitles: "Sottotitoli",
    language: "Lingua",
    chooseLanguage: "Scegli la lingua",
    playPause: "Riproduci o metti in pausa",
    madeWith: "Realizzato con Dedalo",
  },
  // Portugués de Brasil por defecto; las diferencias de Portugal van en `pt-PT` (abajo).
  pt: {
    start: "Começar",
    watch: "Assistir",
    choose: "Escolha",
    replay: "Assistir de novo",
    end: "Fim",
    ending: "final",
    tagline: "Microdrama interativo. Você decide como a história continua.",
    taglineLinear: "Um microdrama em episódios curtos.",
    prevEpisode: "Episódio anterior",
    nextEpisode: "Próximo episódio",
    sound: "Som",
    fullscreen: "Tela cheia",
    subtitles: "Legendas",
    language: "Idioma",
    chooseLanguage: "Escolha o idioma",
    playPause: "Reproduzir ou pausar",
    madeWith: "Feito com Dedalo",
  },
  pl: {
    start: "Zacznij",
    watch: "Oglądaj",
    choose: "Wybierz",
    replay: "Obejrzyj ponownie",
    end: "Koniec",
    ending: "zakończenie",
    tagline: "Interaktywny mikrodramat. To ty decydujesz, jak potoczy się historia.",
    taglineLinear: "Mikrodramat w krótkich odcinkach.",
    prevEpisode: "Poprzedni odcinek",
    nextEpisode: "Następny odcinek",
    sound: "Dźwięk",
    fullscreen: "Pełny ekran",
    subtitles: "Napisy",
    language: "Język",
    chooseLanguage: "Wybierz język",
    playPause: "Odtwórz lub wstrzymaj",
    madeWith: "Stworzone w Dedalo",
  },
  tr: {
    start: "Başla",
    watch: "İzle",
    choose: "Seç",
    replay: "Tekrar izle",
    end: "Son",
    ending: "final",
    tagline: "Etkileşimli mikro dram. Hikâyenin nasıl devam edeceğine sen karar veriyorsun.",
    taglineLinear: "Kısa bölümlerden oluşan bir mikro dram.",
    prevEpisode: "Önceki bölüm",
    nextEpisode: "Sonraki bölüm",
    sound: "Ses",
    fullscreen: "Tam ekran",
    subtitles: "Altyazılar",
    language: "Dil",
    chooseLanguage: "Dil seç",
    playPause: "Oynat veya duraklat",
    madeWith: "Dedalo ile yapıldı",
  },
  ru: {
    start: "Начать",
    watch: "Смотреть",
    choose: "Выберите",
    replay: "Смотреть снова",
    end: "Конец",
    ending: "финал",
    tagline: "Интерактивная микродрама. Вы решаете, как продолжится история.",
    taglineLinear: "Микродрама в коротких сериях.",
    prevEpisode: "Предыдущая серия",
    nextEpisode: "Следующая серия",
    sound: "Звук",
    fullscreen: "Во весь экран",
    subtitles: "Субтитры",
    language: "Язык",
    chooseLanguage: "Выберите язык",
    playPause: "Воспроизвести или приостановить",
    madeWith: "Сделано в Dedalo",
  },
  nl: {
    start: "Beginnen",
    watch: "Kijken",
    choose: "Kies",
    replay: "Opnieuw kijken",
    end: "Einde",
    ending: "einde",
    tagline: "Interactief microdrama. Jij bepaalt hoe het verhaal verdergaat.",
    taglineLinear: "Een microdrama in korte afleveringen.",
    prevEpisode: "Vorige aflevering",
    nextEpisode: "Volgende aflevering",
    sound: "Geluid",
    fullscreen: "Volledig scherm",
    subtitles: "Ondertiteling",
    language: "Taal",
    chooseLanguage: "Kies je taal",
    playPause: "Afspelen of pauzeren",
    madeWith: "Gemaakt met Dedalo",
  },
  cs: {
    start: "Začít",
    watch: "Sledovat",
    choose: "Vyber si",
    replay: "Přehrát znovu",
    end: "Konec",
    ending: "konec",
    tagline: "Interaktivní mikrodrama. Ty rozhoduješ, jak bude příběh pokračovat.",
    taglineLinear: "Mikrodrama v krátkých dílech.",
    prevEpisode: "Předchozí díl",
    nextEpisode: "Další díl",
    sound: "Zvuk",
    fullscreen: "Celá obrazovka",
    subtitles: "Titulky",
    language: "Jazyk",
    chooseLanguage: "Vyber si jazyk",
    playPause: "Přehrát nebo pozastavit",
    madeWith: "Vytvořeno v Dedalo",
  },
  ar: {
    start: "ابدأ",
    watch: "شاهد",
    choose: "اختر",
    replay: "شاهد مجددًا",
    end: "النهاية",
    ending: "نهاية",
    tagline: "دراما قصيرة تفاعلية. أنت من يقرر كيف تستمر القصة.",
    taglineLinear: "دراما قصيرة في حلقات قصيرة.",
    prevEpisode: "الحلقة السابقة",
    nextEpisode: "الحلقة التالية",
    sound: "الصوت",
    fullscreen: "ملء الشاشة",
    subtitles: "الترجمة",
    language: "اللغة",
    chooseLanguage: "اختر لغتك",
    playPause: "تشغيل أو إيقاف مؤقت",
    madeWith: "صُنع باستخدام Dedalo",
  },
  zh: {
    start: "开始",
    watch: "观看",
    choose: "请选择",
    replay: "重新观看",
    end: "完",
    ending: "结局",
    tagline: "互动微短剧。故事如何发展，由你决定。",
    taglineLinear: "一集一集看下去的微短剧。",
    prevEpisode: "上一集",
    nextEpisode: "下一集",
    sound: "声音",
    fullscreen: "全屏",
    subtitles: "字幕",
    language: "语言",
    chooseLanguage: "选择语言",
    playPause: "播放或暂停",
    madeWith: "由 Dedalo 制作",
  },
  ja: {
    start: "スタート",
    watch: "見る",
    choose: "選んでください",
    replay: "もう一度見る",
    end: "終わり",
    ending: "エンディング",
    tagline: "インタラクティブなショートドラマ。物語の続きはあなたが決める。",
    taglineLinear: "短いエピソードで綴るショートドラマ。",
    prevEpisode: "前のエピソード",
    nextEpisode: "次のエピソード",
    sound: "サウンド",
    fullscreen: "全画面表示",
    subtitles: "字幕",
    language: "言語",
    chooseLanguage: "言語を選択",
    playPause: "再生または一時停止",
    madeWith: "Dedaloで制作",
  },
  hu: {
    start: "Kezdés",
    watch: "Megnézem",
    choose: "Válassz",
    replay: "Újranézés",
    end: "Vége",
    ending: "befejezés",
    tagline: "Interaktív minidráma. Te döntöd el, hogyan folytatódik a történet.",
    taglineLinear: "Minidráma rövid epizódokban.",
    prevEpisode: "Előző epizód",
    nextEpisode: "Következő epizód",
    sound: "Hang",
    fullscreen: "Teljes képernyő",
    subtitles: "Feliratok",
    language: "Nyelv",
    chooseLanguage: "Válassz nyelvet",
    playPause: "Lejátszás vagy szünet",
    madeWith: "Készült a Dedalóval",
  },
  ko: {
    start: "시작",
    watch: "보기",
    choose: "선택하세요",
    replay: "다시 보기",
    end: "끝",
    ending: "엔딩",
    tagline: "인터랙티브 숏드라마. 이야기의 다음 전개는 당신이 결정합니다.",
    taglineLinear: "짧은 에피소드로 이어지는 숏드라마.",
    prevEpisode: "이전 에피소드",
    nextEpisode: "다음 에피소드",
    sound: "소리",
    fullscreen: "전체 화면",
    subtitles: "자막",
    language: "언어",
    chooseLanguage: "언어를 선택하세요",
    playPause: "재생 또는 일시정지",
    madeWith: "Dedalo로 제작",
  },
  hi: {
    start: "शुरू करें",
    watch: "देखें",
    choose: "चुनें",
    replay: "फिर से देखें",
    end: "समाप्त",
    ending: "अंत",
    tagline: "इंटरैक्टिव माइक्रोड्रामा। कहानी आगे कैसे बढ़ेगी, यह आप तय करते हैं।",
    taglineLinear: "छोटे एपिसोड में एक माइक्रोड्रामा।",
    prevEpisode: "पिछला एपिसोड",
    nextEpisode: "अगला एपिसोड",
    sound: "आवाज़",
    fullscreen: "फ़ुल स्क्रीन",
    subtitles: "सबटाइटल",
    language: "भाषा",
    chooseLanguage: "अपनी भाषा चुनें",
    playPause: "चलाएँ या रोकें",
    madeWith: "Dedalo से बनाया गया",
  },
};

/** Variantes regionales: solo lo que cambia respecto a la base. */
const VARIANTS: Record<string, Partial<ShareUiStrings>> = {
  "pt-pt": {
    watch: "Ver",
    choose: "Escolhe",
    replay: "Ver novamente",
    tagline: "Microdrama interativo. És tu quem decide como a história continua.",
    fullscreen: "Ecrã inteiro",
    chooseLanguage: "Escolhe o idioma",
    playPause: "Reproduzir ou pausar",
  },
};

/** Lenguas que se escriben de derecha a izquierda (de XTTS-v2 solo el árabe; el resto, por si acaso). */
const RTL = new Set(["ar", "he", "fa", "ur"]);

/** Textos de la interfaz en `lang` (BCP-47); inglés si no está. */
export function shareUi(lang: string): ShareUiStrings {
  const full = lang.toLowerCase();
  const base = full.split("-")[0];
  const strings = UI[base] ?? UI.en;
  const variant = VARIANTS[full];
  return variant ? { ...strings, ...variant } : strings;
}

/** Dirección del texto en `lang`. */
export function textDir(lang: string): "rtl" | "ltr" {
  return RTL.has(lang.split("-")[0].toLowerCase()) ? "rtl" : "ltr";
}

/**
 * Nombre de la lengua en ella misma («Français», «English»), para el selector. Con la base si la serie solo
 * tiene una variante (`withRegion` false) y con la región si tiene varias («português (Brasil)»).
 */
export function nativeLanguageName(lang: string, withRegion: boolean): string {
  const tag = withRegion ? lang : lang.split("-")[0];
  try {
    const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    if (name && name.toLowerCase() !== tag.toLowerCase()) return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
  } catch {
    // Etiqueta que el ICU no conoce: abajo, el código.
  }
  return tag.toUpperCase();
}
