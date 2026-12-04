//! Acesso ao SQLite (ADR 0003). As regras ficam em `domain`; aqui só ler e gravar.

use std::str::FromStr;

use futures_util::TryStreamExt;
use serde::Serialize;
use serde_json::Value;
use sqlx::sqlite::{
    SqliteConnectOptions, SqliteConnection, SqliteExecutor, SqliteJournalMode, SqlitePoolOptions,
    SqliteRow,
};
use sqlx::{AssertSqlSafe, Column, ConnectOptions, Row, SqlitePool, TypeInfo, ValueRef};
use utoipa::ToSchema;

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

/// Resultado do SQL livre: nomes das colunas e linhas com os valores nativos do SQLite.
#[derive(Debug, Serialize, ToSchema)]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    /// Havia mais linhas que o limite.
    pub truncated: bool,
}

/// Roda o SQL numa conexão aberta só para leitura (`SQLITE_OPEN_READONLY`): nenhum
/// comando (PRAGMA, ATTACH, vários statements) consegue escrever. Devolve até `limit` linhas.
pub async fn read_only_query(
    pool: &SqlitePool,
    sql: &str,
    limit: usize,
) -> Result<QueryResult, sqlx::Error> {
    let options = pool.connect_options().as_ref().clone().read_only(true);
    let mut conn: SqliteConnection = options.connect().await?;
    let mut stream = sqlx::query(AssertSqlSafe(sql.to_owned())).fetch(&mut conn);
    let mut rows = Vec::new();
    while rows.len() <= limit {
        match stream.try_next().await? {
            Some(row) => rows.push(row),
            None => break,
        }
    }
    let columns = rows.first().map_or_else(Vec::new, |row| {
        row.columns().iter().map(|c| c.name().to_owned()).collect()
    });
    let truncated = rows.len() > limit;
    rows.truncate(limit);
    Ok(QueryResult {
        columns,
        rows: rows.iter().map(json_row).collect(),
        truncated,
    })
}

fn json_row(row: &SqliteRow) -> Vec<Value> {
    (0..row.len()).map(|i| json_value(row, i)).collect()
}

fn json_value(row: &SqliteRow, i: usize) -> Value {
    let raw = row.try_get_raw(i).expect("column index in range");
    if raw.is_null() {
        return Value::Null;
    }
    match raw.type_info().name() {
        "INTEGER" => row.try_get_unchecked::<i64, _>(i).unwrap().into(),
        "REAL" => row.try_get_unchecked::<f64, _>(i).unwrap().into(),
        "BLOB" => row
            .try_get_unchecked::<Vec<u8>, _>(i)
            .unwrap()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
            .into(),
        _ => row.try_get_unchecked::<String, _>(i).unwrap().into(),
    }
}

#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct ColumnSchema {
    pub name: String,
    #[serde(rename = "type")]
    #[sqlx(rename = "type")]
    pub column_type: String,
    #[sqlx(rename = "notnull")]
    pub not_null: bool,
    #[sqlx(rename = "pk")]
    pub primary_key: bool,
    #[sqlx(rename = "dflt_value")]
    pub default: Option<String>,
}

/// `column` aponta para `table`.`references`.
#[derive(Debug, Serialize, ToSchema, sqlx::FromRow)]
pub struct ForeignKey {
    #[sqlx(rename = "from")]
    pub column: String,
    pub table: String,
    #[sqlx(rename = "to")]
    pub references: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TableSchema {
    pub name: String,
    pub columns: Vec<ColumnSchema>,
    pub foreign_keys: Vec<ForeignKey>,
}

/// As tabelas de domínio como estão no banco agora (sem `api_keys` e `_sqlx_migrations`).
pub async fn live_schema(pool: &SqlitePool) -> Result<Vec<TableSchema>, sqlx::Error> {
    let names: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT IN ('api_keys', '_sqlx_migrations') AND name NOT LIKE 'sqlite_%'
         ORDER BY name",
    )
    .fetch_all(pool)
    .await?;
    let mut tables = Vec::new();
    for name in names {
        let columns = sqlx::query_as(
            "SELECT name, type, \"notnull\", pk, dflt_value FROM pragma_table_info(?) ORDER BY cid",
        )
        .bind(&name)
        .fetch_all(pool)
        .await?;
        let foreign_keys = sqlx::query_as(
            "SELECT \"from\", \"table\", \"to\" FROM pragma_foreign_key_list(?) ORDER BY id, seq",
        )
        .bind(&name)
        .fetch_all(pool)
        .await?;
        tables.push(TableSchema {
            name,
            columns,
            foreign_keys,
        });
    }
    Ok(tables)
}
