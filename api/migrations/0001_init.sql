-- Valores monetários em centavos inteiros (ADR 0007). Meses como TEXT 'YYYY-MM' (ADR 0011).

CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    emoji TEXT NOT NULL,
    name TEXT NOT NULL
);

INSERT INTO categories (id, emoji, name) VALUES
    (1, '⛽️', 'Combustível'),
    (2, '🚗', 'Carro'),
    (3, '❤️', 'Namorada'),
    (4, '🐈', 'Pet'),
    (5, '🍔', 'Comida fora'),
    (6, '🛒', 'Mercado'),
    (7, '💪', 'Academia'),
    (8, '💊', 'Saúde'),
    (9, '🖥️', 'Tecnologia'),
    (10, '📖', 'Estudos'),
    (11, '👕', 'Roupas'),
    (12, '💈', 'Cuidados'),
    (13, '🎮', 'Lazer'),
    (14, '🏝️', 'Viagem'),
    (15, '🎁', 'Presentes'),
    (16, '🎉', 'Festas'),
    (17, '❔', 'Outros');

CREATE TABLE incomes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('fixed', 'variable')),
    month TEXT,       -- variable
    date TEXT,        -- variable
    start_month TEXT, -- fixed
    end_month TEXT    -- fixed
);

CREATE TABLE expenses (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('recurring', 'installment', 'one_off', 'estimate')),
    payment TEXT NOT NULL CHECK (payment IN ('credit', 'debit')),
    category_id INTEGER NOT NULL REFERENCES categories (id),
    month TEXT,          -- one_off
    date TEXT,           -- one_off
    start_month TEXT,    -- recurring, estimate, installment
    end_month TEXT,      -- recurring, estimate
    installments INTEGER -- installment
);

CREATE TABLE goals (
    month TEXT PRIMARY KEY,
    savings_goal_cents INTEGER NOT NULL
);
