-- Gasto planejado (ADR 0013): registrado, mas fora do limite do mês.

ALTER TABLE expenses ADD COLUMN planned BOOLEAN NOT NULL DEFAULT 0;
