-- v5 (26-12-2026): eje de la escena en una frase por plano («la cámara al sur del banco; Elian a la
-- izquierda, Bibo a la derecha»). Lo escribe el planificador y el compilador lo manda como «Axis».
ALTER TABLE dedalo_shots ADD COLUMN axis TEXT NULL AFTER last_frame_context;
