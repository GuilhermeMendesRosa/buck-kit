-- Parte da entrada variável que vai pro limite (ADR 0013). As que já existem contam inteiras.

ALTER TABLE incomes ADD COLUMN released_cents INTEGER NOT NULL DEFAULT 0;

UPDATE incomes SET released_cents = amount_cents WHERE kind = 'variable';
