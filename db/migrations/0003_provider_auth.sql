-- Migración 0003: Credenciales OAuth de proveedores (Buzzy, Vulcano)
-- Secreto server-side: NO se expone al cliente. Cifrado opcional con DEDALO_SECRET_KEY.

CREATE TABLE IF NOT EXISTS dedalo_provider_auth (
  provider VARCHAR(50) PRIMARY KEY,
  client_information JSON DEFAULT NULL COMMENT 'DCR: client_id, issuer, etc. (cifrado en reposo si DEDALO_SECRET_KEY)',
  tokens JSON DEFAULT NULL COMMENT 'access_token, refresh_token, expires_in, issued_at, issuer (cifrado en reposo)',
  code_verifier VARCHAR(255) DEFAULT NULL COMMENT 'PKCE code_verifier (transitorio, se borra tras el intercambio)',
  account VARCHAR(255) DEFAULT NULL COMMENT 'Identificador de cuenta: email, user id, etc.',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Credenciales OAuth de proveedores (Buzzy, Vulcano)';
