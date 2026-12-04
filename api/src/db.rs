//! Acesso ao SQLite (ADR 0003). As regras ficam em `domain`; aqui só ler e gravar.

use std::str::FromStr;

use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteExecutor, SqliteJournalMode, SqlitePoolOptions};

use crate::domain::{Category, Expense, Goal, Income, Month, Prepayment};

/// Abre o banco e aplica as migrations. Uma conexão só: o app é de uma pessoa, e o
/// SQLite em memória dos testes só existe dentro da conexão que o criou.
pub async fn connect(url: &str) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::from_str(url)?
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    Ok(pool)
}

pub async fn list_categories(pool: &SqlitePool) -> Result<Vec<Category>, sqlx::Error> {
    sqlx::query_as("SELECT id, emoji, name FROM categories ORDER BY id")
        .fetch_all(pool)
        .await
}

pub async fn category_exists(pool: &SqlitePool, id: i64) -> Result<bool, sqlx::Error> {
    let found: Option<i64> = sqlx::query_scalar("SELECT id FROM categories WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(found.is_some())
}

pub async fn list_goals(pool: &SqlitePool) -> Result<Vec<Goal>, sqlx::Error> {
    sqlx::query_as("SELECT month, savings_goal_cents FROM goals")
        .fetch_all(pool)
        .await
}

pub async fn upsert_goal(
    pool: &SqlitePool,
    month: Month,
    savings_goal_cents: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO goals (month, savings_goal_cents) VALUES (?, ?)
         ON CONFLICT (month) DO UPDATE SET savings_goal_cents = excluded.savings_goal_cents",
    )
    .bind(month.to_string())
    .bind(savings_goal_cents)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn list_incomes(pool: &SqlitePool) -> Result<Vec<Income>, sqlx::Error> {
    sqlx::query_as("SELECT * FROM incomes ORDER BY id")
        .fetch_all(pool)
        .await
}

pub async fn get_income(pool: &SqlitePool, id: i64) -> Result<Option<Income>, sqlx::Error> {
    sqlx::query_as("SELECT * FROM incomes WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await
}

/// Grava uma entrada nova (o `id` recebido é ignorado) e devolve com o `id` gerado.
pub async fn insert_income<'c>(
    conn: impl SqliteExecutor<'c>,
    income: &Income,
) -> Result<Income, sqlx::Error> {
    sqlx::query_as(
        "INSERT INTO incomes (name, amount_cents, kind, month, date, start_month, end_month,
         released_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(&income.name)
    .bind(income.amount_cents)
    .bind(income.kind)
    .bind(income.month.map(|m| m.to_string()))
    .bind(&income.date)
    .bind(income.start_month.map(|m| m.to_string()))
    .bind(income.end_month.map(|m| m.to_string()))
    .bind(income.released_cents)
    .fetch_one(conn)
    .await
}

pub async fn update_income<'c>(
    conn: impl SqliteExecutor<'c>,
    income: &Income,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE incomes SET name = ?, amount_cents = ?, month = ?, date = ?, start_month = ?,
         end_month = ?, released_cents = ? WHERE id = ?",
    )
    .bind(&income.name)
    .bind(income.amount_cents)
    .bind(income.month.map(|m| m.to_string()))
    .bind(&income.date)
    .bind(income.start_month.map(|m| m.to_string()))
    .bind(income.end_month.map(|m| m.to_string()))
    .bind(income.released_cents)
    .bind(income.id)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn delete_income(pool: &SqlitePool, id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM incomes WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn list_expenses(pool: &SqlitePool) -> Result<Vec<Expense>, sqlx::Error> {
    sqlx::query_as("SELECT * FROM expenses ORDER BY id")
        .fetch_all(pool)
        .await
}

pub async fn get_expense(pool: &SqlitePool, id: i64) -> Result<Option<Expense>, sqlx::Error> {
    sqlx::query_as("SELECT * FROM expenses WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await
}

/// Grava um gasto novo (o `id` recebido é ignorado) e devolve com o `id` gerado.
pub async fn insert_expense<'c>(
    conn: impl SqliteExecutor<'c>,
    expense: &Expense,
) -> Result<Expense, sqlx::Error> {
    sqlx::query_as(
        "INSERT INTO expenses (name, amount_cents, kind, payment, category_id, month, date,
         start_month, end_month, installments, planned)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(&expense.name)
    .bind(expense.amount_cents)
    .bind(expense.kind)
    .bind(expense.payment)
    .bind(expense.category_id)
    .bind(expense.month.map(|m| m.to_string()))
    .bind(&expense.date)
    .bind(expense.start_month.map(|m| m.to_string()))
    .bind(expense.end_month.map(|m| m.to_string()))
    .bind(expense.installments)
    .bind(expense.planned)
    .fetch_one(conn)
    .await
}

pub async fn update_expense<'c>(
    conn: impl SqliteExecutor<'c>,
    expense: &Expense,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "UPDATE expenses SET name = ?, amount_cents = ?, payment = ?, category_id = ?, month = ?,
         date = ?, start_month = ?, end_month = ?, installments = ?, planned = ? WHERE id = ?",
    )
    .bind(&expense.name)
    .bind(expense.amount_cents)
    .bind(expense.payment)
    .bind(expense.category_id)
    .bind(expense.month.map(|m| m.to_string()))
    .bind(&expense.date)
    .bind(expense.start_month.map(|m| m.to_string()))
    .bind(expense.end_month.map(|m| m.to_string()))
    .bind(expense.installments)
    .bind(expense.planned)
    .bind(expense.id)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn delete_expense(pool: &SqlitePool, id: i64) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM expenses WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn list_prepayments(pool: &SqlitePool) -> Result<Vec<Prepayment>, sqlx::Error> {
    sqlx::query_as("SELECT * FROM installment_prepayments ORDER BY month")
        .fetch_all(pool)
        .await
}

pub async fn list_prepayments_of(
    pool: &SqlitePool,
    expense_id: i64,
) -> Result<Vec<Prepayment>, sqlx::Error> {
    sqlx::query_as("SELECT * FROM installment_prepayments WHERE expense_id = ? ORDER BY month")
        .bind(expense_id)
        .fetch_all(pool)
        .await
}

/// Grava uma antecipação nova (o `id` recebido é ignorado) e devolve com o `id` gerado.
pub async fn insert_prepayment(
    pool: &SqlitePool,
    prepayment: &Prepayment,
) -> Result<Prepayment, sqlx::Error> {
    sqlx::query_as(
        "INSERT INTO installment_prepayments (expense_id, month, count, discount_cents)
         VALUES (?, ?, ?, ?) RETURNING *",
    )
    .bind(prepayment.expense_id)
    .bind(prepayment.month.to_string())
    .bind(prepayment.count)
    .bind(prepayment.discount_cents)
    .fetch_one(pool)
    .await
}

/// Apaga a antecipação; devolve se ela existia.
pub async fn delete_prepayment(pool: &SqlitePool, id: i64) -> Result<bool, sqlx::Error> {
    let result = sqlx::query("DELETE FROM installment_prepayments WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await?;
    Ok(result.rows_affected() > 0)
}

pub async fn insert_api_key(pool: &SqlitePool, key_hash: &str) -> Result<(), sqlx::Error> {
    sqlx::query("INSERT INTO api_keys (key_hash) VALUES (?)")
        .bind(key_hash)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn api_key_exists(pool: &SqlitePool, key_hash: &str) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM api_keys WHERE key_hash = ?)")
        .bind(key_hash)
        .fetch_one(pool)
        .await
}
