-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0005 · skill `micro-series`
-- Añade los campos del modelo de datos de la skill `micro-series` (guion base, estilo visual
-- estructurado, plan de episodios, ajustes de producción, estado del asistente, biblia ampliada
-- de personajes/localizaciones/props, cliffhanger de nodo y props/música por plano).
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real (fase 2); hasta entonces
-- el backend activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0004.
-- Todos los campos son opcionales (NULL): las filas existentes siguen cargando igual.
-- ─────────────────────────────────────────────────────────────────────────

-- Series: guion base, estilo visual estructurado, plan de episodios, ajustes de producción y wizard
ALTER TABLE dedalo_series
  -- `visual_style` existe en types.ts desde el inicio pero nunca se migró a MySQL: se añade aquí
  -- de paso porque `createSeries` (mysql.ts) ya la persiste.
  ADD COLUMN visual_style TEXT NULL COMMENT 'estilo visual compilado (texto), usado por el pipeline' AFTER tone,
  ADD COLUMN skill VARCHAR(60) NULL COMMENT 'skill activa del Director, p.ej. "micro-series"' AFTER owner,
  ADD COLUMN protagonist VARCHAR(300) NULL COMMENT 'protagonista de la serie' AFTER skill,
  ADD COLUMN protagonist_desire VARCHAR(500) NULL COMMENT 'qué quiere conseguir el protagonista' AFTER protagonist,
  ADD COLUMN secret TEXT NULL COMMENT 'secreto que sostiene la intriga' AFTER protagonist_desire,
  ADD COLUMN clues JSON NULL COMMENT 'pistas sobre el secreto' AFTER secret,
  ADD COLUMN truth TEXT NULL COMMENT 'verdad final que resuelve el secreto' AFTER clues,
  ADD COLUMN era VARCHAR(160) NULL COMMENT 'época/ambientación de la serie' AFTER truth,
  ADD COLUMN visual_style_spec JSON NULL COMMENT 'estilo visual estructurado (paso 2 del asistente)' AFTER era,
  ADD COLUMN episode_count INT NULL COMMENT 'número de episodios planificados' AFTER visual_style_spec,
  ADD COLUMN episode_duration_seconds INT NULL COMMENT 'duración objetivo de cada episodio' AFTER episode_count,
  ADD COLUMN production_settings JSON NULL COMMENT 'ajustes de producción (proveedor, modelo, resolución, banda sonora)' AFTER episode_duration_seconds,
  ADD COLUMN wizard JSON NULL COMMENT 'estado del asistente (wizard) del Director' AFTER production_settings;

-- Characters: biblia de apariencia ampliada, prompt bloqueado y hoja de referencia
ALTER TABLE dedalo_characters
  ADD COLUMN personality TEXT NULL COMMENT 'personalidad del personaje' AFTER voice_id,
  ADD COLUMN face TEXT NULL COMMENT 'rasgos faciales' AFTER personality,
  ADD COLUMN hair TEXT NULL COMMENT 'pelo (color, corte, peinado)' AFTER face,
  ADD COLUMN build TEXT NULL COMMENT 'complexión física' AFTER hair,
  ADD COLUMN wardrobe TEXT NULL COMMENT 'vestuario por defecto' AFTER build,
  ADD COLUMN distinctive_trait TEXT NULL COMMENT 'rasgo distintivo que ancla la identidad visual' AFTER wardrobe,
  ADD COLUMN voice_description TEXT NULL COMMENT 'descripción de la voz para guiar el TTS' AFTER distinctive_trait,
  ADD COLUMN locked_prompt TEXT NULL COMMENT 'prompt bloqueado (inglés, un párrafo) de identidad visual' AFTER voice_description,
  ADD COLUMN portrait_url VARCHAR(500) NULL COMMENT 'imagen maestra del personaje' AFTER locked_prompt,
  ADD COLUMN sheet_url VARCHAR(500) NULL COMMENT 'hoja de referencia del personaje' AFTER portrait_url,
  ADD COLUMN wardrobe_variants JSON NULL COMMENT 'variantes de vestuario, cada una con su hoja de referencia' AFTER sheet_url;

-- Locations: biblia ampliada, prompt bloqueado y hoja de referencia
ALTER TABLE dedalo_locations
  ADD COLUMN kind VARCHAR(16) NULL COMMENT 'interior | exterior' AFTER image_url,
  ADD COLUMN era_state VARCHAR(300) NULL COMMENT 'estado de la localización en esta época' AFTER kind,
  ADD COLUMN default_light VARCHAR(300) NULL COMMENT 'iluminación por defecto' AFTER era_state,
  ADD COLUMN atmosphere VARCHAR(300) NULL COMMENT 'atmósfera (sonido, sensación…)' AFTER default_light,
  ADD COLUMN fixed_elements TEXT NULL COMMENT 'elementos fijos que deben aparecer siempre' AFTER atmosphere,
  ADD COLUMN locked_prompt TEXT NULL COMMENT 'prompt bloqueado (inglés, un párrafo) de identidad visual' AFTER fixed_elements,
  ADD COLUMN sheet_url VARCHAR(500) NULL COMMENT 'hoja de referencia de la localización' AFTER locked_prompt;

-- Props: biblia ampliada, prompt bloqueado y hoja de referencia (misma estructura que locations)
ALTER TABLE dedalo_props
  ADD COLUMN plot_role TEXT NULL COMMENT 'papel del objeto en la trama' AFTER image_url,
  ADD COLUMN shape_size VARCHAR(300) NULL COMMENT 'forma y tamaño' AFTER plot_role,
  ADD COLUMN materials VARCHAR(300) NULL COMMENT 'materiales de los que está hecho' AFTER shape_size,
  ADD COLUMN distinctive_trait TEXT NULL COMMENT 'rasgo distintivo que ancla su identidad visual' AFTER materials,
  ADD COLUMN state VARCHAR(160) NULL COMMENT 'estado del objeto (nuevo, desgastado, roto…)' AFTER distinctive_trait,
  ADD COLUMN locked_prompt TEXT NULL COMMENT 'prompt bloqueado (inglés, un párrafo) de identidad visual' AFTER state,
  ADD COLUMN sheet_url VARCHAR(500) NULL COMMENT 'hoja de referencia del objeto' AFTER locked_prompt;

-- Nodes: gancho de cierre del episodio
ALTER TABLE dedalo_nodes
  ADD COLUMN cliffhanger TEXT NULL COMMENT 'gancho con el que termina el nodo, para el siguiente episodio' AFTER decision_cue;

-- Shots: objetos en plano y música del plano
ALTER TABLE dedalo_shots
  ADD COLUMN prop_ids JSON NULL COMMENT 'objetos (Prop) que aparecen en este plano' AFTER clip_stale,
  ADD COLUMN music_override VARCHAR(300) NULL COMMENT 'null = ajuste de la serie; "none" = sin música; otro texto = música propia' AFTER prop_ids;

-- Lines: `shot_id` existe en types.ts desde Fase 2 (DialogueLine.shot_id) y mysql.ts ya lo
-- persiste/consulta, pero no se migró nunca a MySQL. Se necesita además para `deleteLinesOfShot`
-- (nueva, para las tools de la skill micro-series), así que se añade aquí de paso.
ALTER TABLE dedalo_lines
  ADD COLUMN shot_id VARCHAR(24) NULL COMMENT 'plano/clip al que pertenece el habla; NULL = heredada a nivel de escena (legacy)' AFTER node_id,
  ADD INDEX idx_line_shot (shot_id);
