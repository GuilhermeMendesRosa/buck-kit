//! Handlers HTTP e o contrato OpenAPI (ADR 0005). Validação aqui (422); regra em `domain`.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use utoipa::{IntoParams, OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::db;
use crate::domain::{
    self, Category, Expense, ExpenseKind, Income, IncomeKind, Month, MonthTrend, MonthView,
    Payment, Prepayment, SeriesChange, prepayable, prepayments_fit, split_series_at,
};

#[derive(OpenApi)]
#[openapi(info(
    title = "buck-kit",
    description = "API do buck-kit. Valores em centavos."
))]
struct ApiDoc;

pub fn router() -> OpenApiRouter<SqlitePool> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(get_month))
        .routes(routes!(get_trends))
        .routes(routes!(list_categories))
        .routes(routes!(put_goal))
        .routes(routes!(create_income))
        .routes(routes!(update_income, delete_income))
        .routes(routes!(create_expense))
        .routes(routes!(update_expense, delete_expense))
        .routes(routes!(create_prepayment))
        .routes(routes!(delete_prepayment))
        .routes(routes!(get_schema))
        .routes(routes!(run_query))
}

/// Rotas abertas, sem API key (ADR 0014).
pub fn public_router() -> OpenApiRouter<SqlitePool> {
    OpenApiRouter::new().routes(routes!(health))
}

#[derive(Serialize, ToSchema)]
pub struct Health {
    pub status: String,
}

/// Responde sem API key; o deploy usa para saber se a API subiu.
#[utoipa::path(get, path = "/api/health", responses((status = 200, body = Health)))]
async fn health() -> Json<Health> {
    Json(Health {
        status: "ok".to_owned(),
    })
}

#[derive(Serialize, ToSchema)]
pub struct ErrorBody {
    pub message: String,
}

#[derive(Debug)]
pub enum ApiError {
    Validation(&'static str),
    /// Erro do SQLite no SQL livre, com a mensagem dele.
    Query(String),
    NotFound,
    Database(sqlx::Error),
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        ApiError::Database(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            ApiError::Validation(message) => (StatusCode::UNPROCESSABLE_ENTITY, message),
            ApiError::Query(message) => {
                let body = ErrorBody { message };
                return (StatusCode::UNPROCESSABLE_ENTITY, Json(body)).into_response();
            }
            ApiError::NotFound => (StatusCode::NOT_FOUND, "Lançamento não encontrado."),
            ApiError::Database(error) => {
                eprintln!("database error: {error}");
                (StatusCode::INTERNAL_SERVER_ERROR, "Erro interno.")
            }
        };
        let body = ErrorBody {
            message: message.to_owned(),
        };
        (status, Json(body)).into_response()
    }
}

type ApiResult<T> = Result<T, ApiError>;

fn parse_month(text: &str) -> ApiResult<Month> {
    text.parse()
        .map_err(|_| ApiError::Validation("Mês inválido: use AAAA-MM."))
}

fn required_month(text: Option<String>) -> ApiResult<Month> {
    parse_month(&text.ok_or(ApiError::Validation("Informe o mês."))?)
}

fn optional_month(text: Option<String>) -> ApiResult<Option<Month>> {
    text.map(|text| parse_month(&text)).transpose()
}

fn valid_date(text: Option<String>) -> ApiResult<String> {
    let text = text.unwrap_or_default();
    let date_shape = |b: &[u8]| {
        b.len() == 10
            && b.iter().enumerate().all(|(i, c)| match i {
                4 | 7 => *c == b'-',
                _ => c.is_ascii_digit(),
            })
    };
    if date_shape(text.as_bytes()) && parse_month(&text[..7]).is_ok() {
        Ok(text)
    } else {
        Err(ApiError::Validation("Data inválida: use AAAA-MM-DD."))
    }
}

/// Nome sem espaços nas pontas e valor diferente de zero.
fn valid_name_and_amount(name: &str, amount_cents: i64) -> ApiResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(ApiError::Validation("O nome não pode ficar vazio."));
    }
    if amount_cents == 0 {
        return Err(ApiError::Validation("O valor não pode ser zero."));
    }
    Ok(name.to_owned())
}

fn series_range(start: Option<String>, end: Option<String>) -> ApiResult<(Month, Option<Month>)> {
    let start = required_month(start)?;
    let end = optional_month(end)?;
    if end.is_some_and(|end| end < start) {
        return Err(ApiError::Validation(
            "O mês final não pode ser antes do inicial.",
        ));
    }
    Ok((start, end))
}

fn valid_installments(installments: Option<i64>) -> ApiResult<i64> {
    installments.filter(|n| *n >= 1).ok_or(ApiError::Validation(
        "O número de parcelas deve ser pelo menos 1.",
    ))
}

/// Troca o mês só quando o campo veio no corpo.
fn replace_month(field: &mut Option<Month>, text: Option<String>) -> ApiResult<()> {
    if let Some(text) = text {
        *field = Some(parse_month(&text)?);
    }
    Ok(())
}

/// Troca a data só quando o campo veio no corpo.
fn replace_date(field: &mut Option<String>, text: Option<String>) -> ApiResult<()> {
    if text.is_some() {
        *field = Some(valid_date(text)?);
    }
    Ok(())
}

/// Como a série muda a partir de `at`; 422 se ela já acabou antes desse mês.
fn series_change(start: Month, end: Option<Month>, at: Month) -> ApiResult<SeriesChange> {
    split_series_at(start, end, at).ok_or(ApiError::Validation(
        "O lançamento não está ativo neste mês.",
    ))
}

async fn find_income(pool: &SqlitePool, id: i64) -> ApiResult<Income> {
    db::get_income(pool, id).await?.ok_or(ApiError::NotFound)
}

async fn find_expense(pool: &SqlitePool, id: i64) -> ApiResult<Expense> {
    db::get_expense(pool, id).await?.ok_or(ApiError::NotFound)
}

async fn ensure_category(pool: &SqlitePool, id: i64) -> ApiResult<()> {
    if db::category_exists(pool, id).await? {
        Ok(())
    } else {
        Err(ApiError::Validation("Categoria inexistente."))
    }
}

/// Mês da tela de onde a edição ou remoção parte.
#[derive(Deserialize, IntoParams)]
pub struct AtMonth {
    /// AAAA-MM. Em série, a mudança vale deste mês em diante.
    pub month: String,
}

#[utoipa::path(
    get,
    path = "/api/months/{month}",
    params(("month" = String, Path, description = "AAAA-MM")),
    responses(
        (status = 200, body = MonthView),
        (status = 422, body = ErrorBody),
    )
)]
async fn get_month(
    State(pool): State<SqlitePool>,
    Path(month): Path<String>,
) -> ApiResult<Json<MonthView>> {
    let month = parse_month(&month)?;
    let incomes = db::list_incomes(&pool).await?;
    let expenses = db::list_expenses(&pool).await?;
    let prepayments = db::list_prepayments(&pool).await?;
    let goals = db::list_goals(&pool).await?;
    Ok(Json(domain::month_view(
        month,
        &incomes,
        &expenses,
        &prepayments,
        &goals,
    )))
}

/// Janela da série da Análise.
#[derive(Deserialize, IntoParams)]
pub struct TrendsQuery {
    /// AAAA-MM: o último mês da série.
    pub to: String,
    /// Quantos meses até `to`, de 1 a 120. Padrão: 12.
    pub months: Option<i64>,
}

/// Os meses até `to`, do mais antigo ao mais novo, sem os meses vazios do começo.
#[utoipa::path(
    get,
    path = "/api/trends",
    params(TrendsQuery),
    responses(
        (status = 200, body = Vec<MonthTrend>),
        (status = 422, body = ErrorBody),
    )
)]
async fn get_trends(
    State(pool): State<SqlitePool>,
    Query(query): Query<TrendsQuery>,
) -> ApiResult<Json<Vec<MonthTrend>>> {
    let to = parse_month(&query.to)?;
    let months = query.months.unwrap_or(12);
    if !(1..=120).contains(&months) {
        return Err(ApiError::Validation("Informe de 1 a 120 meses."));
    }
    let incomes = db::list_incomes(&pool).await?;
    let expenses = db::list_expenses(&pool).await?;
    let prepayments = db::list_prepayments(&pool).await?;
    let goals = db::list_goals(&pool).await?;
    Ok(Json(domain::trends(
        to,
        months as i32,
        &incomes,
        &expenses,
        &prepayments,
        &goals,
    )))
}

#[utoipa::path(get, path = "/api/categories", responses((status = 200, body = Vec<Category>)))]
async fn list_categories(State(pool): State<SqlitePool>) -> ApiResult<Json<Vec<Category>>> {
    Ok(Json(db::list_categories(&pool).await?))
}

#[derive(Deserialize, ToSchema)]
pub struct GoalInput {
    pub savings_goal_cents: i64,
}

/// Define a meta de poupança do mês em diante.
#[utoipa::path(
    put,
    path = "/api/goals/{month}",
    params(("month" = String, Path, description = "AAAA-MM")),
    request_body = GoalInput,
    responses((status = 204), (status = 422, body = ErrorBody))
)]
async fn put_goal(
    State(pool): State<SqlitePool>,
    Path(month): Path<String>,
    Json(input): Json<GoalInput>,
) -> ApiResult<StatusCode> {
    db::upsert_goal(&pool, parse_month(&month)?, input.savings_goal_cents).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Entrada nova. Fixa pede `start_month` (e `end_month` opcional); variável pede `month` e `date`.
#[derive(Deserialize, ToSchema)]
pub struct IncomeInput {
    pub name: String,
    pub amount_cents: i64,
    pub kind: IncomeKind,
    pub month: Option<String>,
    pub date: Option<String>,
    pub start_month: Option<String>,
    pub end_month: Option<String>,
    /// Só na variável: quanto dela vai pro limite (padrão 0).
    pub released_cents: Option<i64>,
}

fn income_from_input(input: IncomeInput) -> ApiResult<Income> {
    let name = valid_name_and_amount(&input.name, input.amount_cents)?;
    let mut income = Income {
        id: 0,
        name,
        amount_cents: input.amount_cents,
        kind: input.kind,
        month: None,
        date: None,
        start_month: None,
        end_month: None,
        released_cents: 0,
    };
    match input.kind {
        IncomeKind::Variable => {
            income.month = Some(required_month(input.month)?);
            income.date = Some(valid_date(input.date)?);
            income.released_cents =
                valid_released(input.released_cents.unwrap_or(0), input.amount_cents)?;
        }
        IncomeKind::Fixed => {
            let (start, end) = series_range(input.start_month, input.end_month)?;
            income.start_month = Some(start);
            income.end_month = end;
        }
    }
    Ok(income)
}

#[utoipa::path(
    post,
    path = "/api/incomes",
    request_body = IncomeInput,
    responses((status = 201, body = Income), (status = 422, body = ErrorBody))
)]
async fn create_income(
    State(pool): State<SqlitePool>,
    Json(input): Json<IncomeInput>,
) -> ApiResult<(StatusCode, Json<Income>)> {
    let income = db::insert_income(&pool, &income_from_input(input)?).await?;
    Ok((StatusCode::CREATED, Json(income)))
}

/// Edição de entrada. Na variável, `month`, `date` e `released_cents` ausentes ficam como estão.
#[derive(Deserialize, ToSchema)]
pub struct IncomeUpdate {
    pub name: String,
    pub amount_cents: i64,
    pub month: Option<String>,
    pub date: Option<String>,
    pub released_cents: Option<i64>,
}

/// Liberado pro limite de zero até o valor da entrada, inclusive (ADR 0013).
fn valid_released(released_cents: i64, amount_cents: i64) -> ApiResult<i64> {
    if (0..=amount_cents).contains(&released_cents) {
        Ok(released_cents)
    } else {
        Err(ApiError::Validation(
            "O valor liberado deve estar entre 0 e o valor da entrada.",
        ))
    }
}

/// Edita a entrada. Fixa: vale de `month` em diante; variável: edita direto.
#[utoipa::path(
    patch,
    path = "/api/incomes/{id}",
    params(("id" = i64, Path), AtMonth),
    request_body = IncomeUpdate,
    responses(
        (status = 200, body = Income),
        (status = 404, body = ErrorBody),
        (status = 422, body = ErrorBody),
    )
)]
async fn update_income(
    State(pool): State<SqlitePool>,
    Path(id): Path<i64>,
    Query(at): Query<AtMonth>,
    Json(input): Json<IncomeUpdate>,
) -> ApiResult<Json<Income>> {
    let at = parse_month(&at.month)?;
    let name = valid_name_and_amount(&input.name, input.amount_cents)?;
    let old = find_income(&pool, id).await?;
    let mut new = Income {
        name,
        amount_cents: input.amount_cents,
        ..old.clone()
    };
    match (old.kind, old.start_month) {
        (IncomeKind::Fixed, Some(start)) => {
            let change = series_change(start, old.end_month, at)?;
            Ok(Json(edit_income_series(&pool, old, new, change, at).await?))
        }
        _ => {
            replace_month(&mut new.month, input.month)?;
            replace_date(&mut new.date, input.date)?;
            let released = input.released_cents.unwrap_or(old.released_cents);
            new.released_cents = valid_released(released, new.amount_cents)?;
            db::update_income(&pool, &new).await?;
            Ok(Json(new))
        }
    }
}

/// Edita a entrada fixa a partir de `at`: substitui, ou encerra em `at − 1` e cria outra.
async fn edit_income_series(
    pool: &SqlitePool,
    old: Income,
    mut new: Income,
    change: SeriesChange,
    at: Month,
) -> ApiResult<Income> {
    let mut tx = pool.begin().await?;
    let saved = match change {
        SeriesChange::Replace => {
            db::update_income(&mut *tx, &new).await?;
            new
        }
        SeriesChange::EndAt(previous) => {
            let ended = Income {
                end_month: Some(previous),
                ..old
            };
            db::update_income(&mut *tx, &ended).await?;
            new.start_month = Some(at);
            db::insert_income(&mut *tx, &new).await?
        }
    };
    tx.commit().await?;
    Ok(saved)
}

/// Remove a entrada. Fixa: encerra no mês anterior a `month` (ou apaga, se começa nele).
#[utoipa::path(
    delete,
    path = "/api/incomes/{id}",
    params(("id" = i64, Path), AtMonth),
    responses(
        (status = 204),
        (status = 404, body = ErrorBody),
        (status = 422, body = ErrorBody),
    )
)]
async fn delete_income(
    State(pool): State<SqlitePool>,
    Path(id): Path<i64>,
    Query(at): Query<AtMonth>,
) -> ApiResult<StatusCode> {
    let at = parse_month(&at.month)?;
    let income = find_income(&pool, id).await?;
    let change = match (income.kind, income.start_month) {
        (IncomeKind::Fixed, Some(start)) => series_change(start, income.end_month, at)?,
        _ => SeriesChange::Replace,
    };
    match change {
        SeriesChange::Replace => db::delete_income(&pool, id).await?,
        SeriesChange::EndAt(previous) => {
            let ended = Income {
                end_month: Some(previous),
                ..income
            };
            db::update_income(&pool, &ended).await?;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Gasto novo. Recorrente e estimativa pedem `start_month` (e `end_month` opcional);
/// parcelamento pede `start_month` e `installments`; pontual pede `month` e `date`.
#[derive(Deserialize, ToSchema)]
pub struct ExpenseInput {
    pub name: String,
    /// Negativo é cashback.
    pub amount_cents: i64,
    pub kind: ExpenseKind,
    pub payment: Payment,
    pub category_id: i64,
    pub month: Option<String>,
    pub date: Option<String>,
    pub start_month: Option<String>,
    pub end_month: Option<String>,
    pub installments: Option<i64>,
    /// Gasto planejado, fora do limite (padrão `false`).
    pub planned: Option<bool>,
}

async fn expense_from_input(pool: &SqlitePool, input: ExpenseInput) -> ApiResult<Expense> {
    let name = valid_name_and_amount(&input.name, input.amount_cents)?;
    let mut expense = Expense {
        id: 0,
        name,
        amount_cents: input.amount_cents,
        kind: input.kind,
        payment: input.payment,
        category_id: input.category_id,
        month: None,
        date: None,
        start_month: None,
        end_month: None,
        installments: None,
        planned: input.planned.unwrap_or(false),
    };
    match input.kind {
        ExpenseKind::OneOff => {
            expense.month = Some(required_month(input.month)?);
            expense.date = Some(valid_date(input.date)?);
        }
        ExpenseKind::Recurring | ExpenseKind::Estimate => {
            let (start, end) = series_range(input.start_month, input.end_month)?;
            expense.start_month = Some(start);
            expense.end_month = end;
        }
        ExpenseKind::Installment => {
            expense.start_month = Some(required_month(input.start_month)?);
            expense.installments = Some(valid_installments(input.installments)?);
        }
    }
    ensure_category(pool, input.category_id).await?;
    Ok(expense)
}

#[utoipa::path(
    post,
    path = "/api/expenses",
    request_body = ExpenseInput,
    responses((status = 201, body = Expense), (status = 422, body = ErrorBody))
)]
async fn create_expense(
    State(pool): State<SqlitePool>,
    Json(input): Json<ExpenseInput>,
) -> ApiResult<(StatusCode, Json<Expense>)> {
    let expense = expense_from_input(&pool, input).await?;
    let expense = db::insert_expense(&pool, &expense).await?;
    Ok((StatusCode::CREATED, Json(expense)))
}

/// Edição de gasto. Campos opcionais ausentes ficam como estão: `month` e `date` no pontual,
/// `start_month` e `installments` no parcelamento, e `planned` em qualquer tipo.
#[derive(Deserialize, ToSchema)]
pub struct ExpenseUpdate {
    pub name: String,
    pub amount_cents: i64,
    pub payment: Payment,
    pub category_id: i64,
    pub month: Option<String>,
    pub date: Option<String>,
    pub start_month: Option<String>,
    pub installments: Option<i64>,
    pub planned: Option<bool>,
}

/// Edita o gasto. Recorrente e estimativa: vale de `month` em diante; parcelamento: a compra
/// inteira; pontual: direto.
#[utoipa::path(
    patch,
    path = "/api/expenses/{id}",
    params(("id" = i64, Path), AtMonth),
    request_body = ExpenseUpdate,
    responses(
        (status = 200, body = Expense),
        (status = 404, body = ErrorBody),
        (status = 422, body = ErrorBody),
    )
)]
async fn update_expense(
    State(pool): State<SqlitePool>,
    Path(id): Path<i64>,
    Query(at): Query<AtMonth>,
    Json(input): Json<ExpenseUpdate>,
) -> ApiResult<Json<Expense>> {
    let at = parse_month(&at.month)?;
    let name = valid_name_and_amount(&input.name, input.amount_cents)?;
    let old = find_expense(&pool, id).await?;
    ensure_category(&pool, input.category_id).await?;
    let mut new = Expense {
        name,
        amount_cents: input.amount_cents,
        payment: input.payment,
        category_id: input.category_id,
        planned: input.planned.unwrap_or(old.planned),
        ..old.clone()
    };
    ensure_prepayments_still_fit(&pool, &old, &input).await?;
    let saved = match (old.kind, old.start_month) {
        (ExpenseKind::Recurring | ExpenseKind::Estimate, Some(start)) => {
            let change = series_change(start, old.end_month, at)?;
            edit_expense_series(&pool, old, new, change, at).await?
        }
        _ => {
            edit_single_expense(&mut new, input)?;
            db::update_expense(&pool, &new).await?;
            new
        }
    };
    Ok(Json(saved))
}

/// Parcelamento com antecipações: não muda início nem N, e o desconto de cada uma continua
/// cabendo no novo valor da parcela.
async fn ensure_prepayments_still_fit(
    pool: &SqlitePool,
    old: &Expense,
    input: &ExpenseUpdate,
) -> ApiResult<()> {
    if old.kind != ExpenseKind::Installment {
        return Ok(());
    }
    let prepayments = db::list_prepayments_of(pool, old.id).await?;
    if !prepayments.is_empty() && changes_installments(old, input)? {
        return Err(ApiError::Validation(
            "Desfaça as antecipações antes de mudar as parcelas.",
        ));
    }
    for p in &prepayments {
        valid_discount(p.count, input.amount_cents, p.discount_cents)?;
    }
    Ok(())
}

/// A edição do parcelamento muda o início ou o número de parcelas.
fn changes_installments(old: &Expense, input: &ExpenseUpdate) -> ApiResult<bool> {
    let start = optional_month(input.start_month.clone())?;
    Ok(start.is_some_and(|start| old.start_month != Some(start))
        || input
            .installments
            .is_some_and(|n| old.installments != Some(n)))
}

/// Parcelamento (`start_month`, `installments`) ou pontual (`month`, `date`): campo ausente
/// fica como está.
fn edit_single_expense(expense: &mut Expense, input: ExpenseUpdate) -> ApiResult<()> {
    if expense.kind == ExpenseKind::Installment {
        replace_month(&mut expense.start_month, input.start_month)?;
        if input.installments.is_some() {
            expense.installments = Some(valid_installments(input.installments)?);
        }
    } else {
        replace_month(&mut expense.month, input.month)?;
        replace_date(&mut expense.date, input.date)?;
    }
    Ok(())
}

/// Edita a série a partir de `at`: substitui, ou encerra em `at − 1` e cria outra a partir de `at`.
async fn edit_expense_series(
    pool: &SqlitePool,
    old: Expense,
    mut new: Expense,
    change: SeriesChange,
    at: Month,
) -> ApiResult<Expense> {
    let mut tx = pool.begin().await?;
    let saved = match change {
        SeriesChange::Replace => {
            db::update_expense(&mut *tx, &new).await?;
            new
        }
        SeriesChange::EndAt(previous) => {
            let ended = Expense {
                end_month: Some(previous),
                ..old
            };
            db::update_expense(&mut *tx, &ended).await?;
            new.start_month = Some(at);
            db::insert_expense(&mut *tx, &new).await?
        }
    };
    tx.commit().await?;
    Ok(saved)
}

/// Remove o gasto. Recorrente e estimativa: encerra no mês anterior a `month` (ou apaga, se
/// começa nele); parcelamento apaga a compra inteira; pontual apaga direto.
#[utoipa::path(
    delete,
    path = "/api/expenses/{id}",
    params(("id" = i64, Path), AtMonth),
    responses(
        (status = 204),
        (status = 404, body = ErrorBody),
        (status = 422, body = ErrorBody),
    )
)]
async fn delete_expense(
    State(pool): State<SqlitePool>,
    Path(id): Path<i64>,
    Query(at): Query<AtMonth>,
) -> ApiResult<StatusCode> {
    let at = parse_month(&at.month)?;
    let expense = find_expense(&pool, id).await?;
    let change = match (expense.kind, expense.start_month) {
        (ExpenseKind::Recurring | ExpenseKind::Estimate, Some(start)) => {
            series_change(start, expense.end_month, at)?
        }
        _ => SeriesChange::Replace,
    };
    match change {
        SeriesChange::Replace => db::delete_expense(&pool, id).await?,
        SeriesChange::EndAt(previous) => {
            let ended = Expense {
                end_month: Some(previous),
                ..expense
            };
            db::update_expense(&pool, &ended).await?;
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Antecipação de `count` parcelas (as últimas) da compra no mês, com desconto.
#[derive(Deserialize, ToSchema)]
pub struct PrepaymentInput {
    #[schema(example = "2027-02")]
    pub month: String,
    pub count: i64,
    pub discount_cents: i64,
}

/// Antecipa as últimas parcelas do parcelamento no mês (ADR 0012).
#[utoipa::path(
    post,
    path = "/api/expenses/{id}/prepayments",
    params(("id" = i64, Path)),
    request_body = PrepaymentInput,
    responses(
        (status = 201, body = Prepayment),
        (status = 404, body = ErrorBody),
        (status = 422, body = ErrorBody),
    )
)]
async fn create_prepayment(
    State(pool): State<SqlitePool>,
    Path(id): Path<i64>,
    Json(input): Json<PrepaymentInput>,
) -> ApiResult<(StatusCode, Json<Prepayment>)> {
    let expense = find_expense(&pool, id).await?;
    let new = Prepayment {
        id: 0,
        expense_id: id,
        month: parse_month(&input.month)?,
        count: input.count,
        discount_cents: input.discount_cents,
    };
    let mut prepayments = db::list_prepayments_of(&pool, id).await?;
    let (start, total) = validate_prepayment(&expense, &prepayments, &new)?;
    prepayments.push(new.clone());
    if !prepayments_fit(start, total, &prepayments) {
        return Err(ApiError::Validation(
            "Uma antecipação planejada depois deixaria de caber.",
        ));
    }
    let saved = db::insert_prepayment(&pool, &new).await?;
    Ok((StatusCode::CREATED, Json(saved)))
}

/// Regras da antecipação nova, olhando só as antecipações de meses anteriores a ela. Devolve o
/// início e o N da compra.
fn validate_prepayment(
    expense: &Expense,
    existing: &[Prepayment],
    new: &Prepayment,
) -> ApiResult<(Month, i64)> {
    let no_installment = ApiError::Validation("Não há parcela desta compra neste mês.");
    let (ExpenseKind::Installment, Some(start), Some(total)) =
        (expense.kind, expense.start_month, expense.installments)
    else {
        return Err(no_installment);
    };
    if new.count < 1 {
        return Err(ApiError::Validation("A quantidade deve ser pelo menos 1."));
    }
    if existing.iter().any(|p| p.month == new.month) {
        return Err(ApiError::Validation(
            "Já existe uma antecipação desta compra neste mês.",
        ));
    }
    let max = prepayable(start, total, existing, new.month).ok_or(no_installment)?;
    if new.count > max {
        return Err(ApiError::Validation(
            "Não sobram parcelas suficientes para antecipar.",
        ));
    }
    valid_discount(new.count, expense.amount_cents, new.discount_cents)?;
    Ok((start, total))
}

/// Desconto de zero até o valor antecipado (`count` × parcela), exclusive. Valor antecipado que
/// estoura `i64` também é recusado.
fn valid_discount(count: i64, amount_cents: i64, discount_cents: i64) -> ApiResult<()> {
    let prepaid_cents = count.checked_mul(amount_cents);
    if prepaid_cents.is_some_and(|cents| (0..cents).contains(&discount_cents)) {
        Ok(())
    } else {
        Err(ApiError::Validation(
            "O desconto deve ser entre zero e o valor antecipado.",
        ))
    }
}

/// Desfaz a antecipação.
#[utoipa::path(
    delete,
    path = "/api/prepayments/{id}",
    params(("id" = i64, Path)),
    responses((status = 204), (status = 404, body = ErrorBody))
)]
async fn delete_prepayment(
    State(pool): State<SqlitePool>,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    if db::delete_prepayment(&pool, id).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::NotFound)
    }
}

/// Tabelas do banco e o guia do que cada uma significa.
#[derive(Serialize, ToSchema)]
pub struct SchemaView {
    pub tables: Vec<db::TableSchema>,
    /// Significado de cada tabela e coluna e as regras de domínio (markdown).
    pub guide: String,
}

/// Explica o banco: cada tabela com colunas, tipos e chaves estrangeiras, e um guia com o
/// significado de cada coluna e as regras (centavos, séries, parcelas, planejado). Leia
/// antes de escrever SQL para `run_query`.
#[utoipa::path(get, path = "/api/schema", responses((status = 200, body = SchemaView)))]
async fn get_schema(State(pool): State<SqlitePool>) -> ApiResult<Json<SchemaView>> {
    Ok(Json(SchemaView {
        tables: db::live_schema(&pool).await?,
        guide: include_str!("schema.md").to_owned(),
    }))
}

#[derive(Deserialize, ToSchema)]
pub struct QueryInput {
    /// SQL do SQLite. Só leitura: escrita responde 422.
    pub sql: String,
}

const QUERY_ROW_LIMIT: usize = 500;

/// Roda SQL livre, só leitura, no banco do app, para análises e projeções que as outras
/// rotas não dão. Devolve até 500 linhas (`truncated` diz se havia mais): agregue no SQL.
/// Valores em centavos. Consulte `get_schema` antes. Erro do SQLite responde 422 com a mensagem.
#[utoipa::path(
    post,
    path = "/api/query",
    request_body = QueryInput,
    responses(
        (status = 200, body = db::QueryResult),
        (status = 422, body = ErrorBody),
    )
)]
async fn run_query(
    State(pool): State<SqlitePool>,
    Json(input): Json<QueryInput>,
) -> ApiResult<Json<db::QueryResult>> {
    if input.sql.trim().is_empty() {
        return Err(ApiError::Validation("Informe o SQL."));
    }
    match db::read_only_query(&pool, &input.sql, QUERY_ROW_LIMIT).await {
        Ok(result) => Ok(Json(result)),
        Err(sqlx::Error::Database(error)) => Err(ApiError::Query(error.message().to_owned())),
        Err(error) => Err(error.into()),
    }
}
