-- Antecipação de parcelas (ADR 0012): saem as últimas parcelas da compra.

CREATE TABLE installment_prepayments (
    id INTEGER PRIMARY KEY,
    expense_id INTEGER NOT NULL REFERENCES expenses (id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    count INTEGER NOT NULL,
    discount_cents INTEGER NOT NULL,
    UNIQUE (expense_id, month)
);
