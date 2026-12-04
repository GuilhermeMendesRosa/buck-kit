use axum::Router;
use axum::body::Body;
use axum::http::header::AUTHORIZATION;
use axum::http::{HeaderValue, Request, StatusCode};
use axum::middleware::map_request;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;

async fn test_app() -> Router {
    authed(api::db::connect("sqlite::memory:").await.unwrap()).await
}

/// App com uma API key cadastrada e um layer que manda o header em todo request.
async fn authed(pool: SqlitePool) -> Router {
    let key = api::auth::create_api_key(&pool).await.unwrap();
    let bearer = HeaderValue::from_str(&format!("Bearer {key}")).unwrap();
    api::app(pool).layer(map_request(move |mut request: Request<Body>| {
        let bearer = bearer.clone();
        async move {
            request.headers_mut().insert(AUTHORIZATION, bearer);
            request
        }
    }))
}

/// App sem o layer do header, para testar a autenticação.
async fn bare_app() -> (Router, String) {
    let pool = api::db::connect("sqlite::memory:").await.unwrap();
    let key = api::auth::create_api_key(&pool).await.unwrap();
    (api::app(pool), key)
}

async fn status_with(app: &Router, uri: &str, authorization: Option<&str>) -> StatusCode {
    let mut request = Request::builder().uri(uri);
    if let Some(value) = authorization {
        request = request.header(AUTHORIZATION, value);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    response.status()
}

#[tokio::test]
async fn api_routes_require_a_known_api_key() {
    let (app, key) = bare_app().await;
    let uri = "/api/categories";
    assert_eq!(status_with(&app, uri, None).await, StatusCode::UNAUTHORIZED);
    assert_eq!(
        status_with(&app, uri, Some("Bearer wrong")).await,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        status_with(&app, uri, Some(&key)).await,
        StatusCode::UNAUTHORIZED,
        "sem o prefixo Bearer"
    );
    assert_eq!(
        status_with(&app, uri, Some(&format!("Bearer {key}"))).await,
        StatusCode::OK
    );
}

#[tokio::test]
async fn non_ascii_authorization_is_rejected() {
    let (app, _) = bare_app().await;
    let request = Request::builder()
        .uri("/api/categories")
        .header(
            AUTHORIZATION,
            HeaderValue::from_bytes(b"Bearer \xff").unwrap(),
        )
        .body(Body::empty())
        .unwrap();
    let response = app.oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn startup_options() {
    let pool = api::db::connect("sqlite::memory:").await.unwrap();
    let key = api::new_api_key_if_asked(&pool, Some("create-api-key".into())).await;
    let hash = api::auth::hash(&key.unwrap());
    assert!(api::db::api_key_exists(&pool, &hash).await.unwrap());
    assert_eq!(
        api::new_api_key_if_asked(&pool, Some("serve".into())).await,
        None
    );
    assert_eq!(api::new_api_key_if_asked(&pool, None).await, None);
    assert_eq!(api::bind_addr(None), "127.0.0.1:3000");
    assert_eq!(
        api::bind_addr(Some("172.17.0.1:3000".into())),
        "172.17.0.1:3000"
    );
}

#[tokio::test]
async fn health_is_open() {
    let (app, _) = bare_app().await;
    assert_eq!(status_with(&app, "/api/health", None).await, StatusCode::OK);
}

#[tokio::test]
async fn api_keys_are_random_and_stored_hashed() {
    let pool = api::db::connect("sqlite::memory:").await.unwrap();
    let first = api::auth::create_api_key(&pool).await.unwrap();
    let second = api::auth::create_api_key(&pool).await.unwrap();
    assert_eq!(first.len(), 64);
    assert_ne!(first, second);
    assert!(
        api::db::api_key_exists(&pool, &api::auth::hash(&first))
            .await
            .unwrap()
    );
    assert!(!api::db::api_key_exists(&pool, &first).await.unwrap());
    assert_eq!(
        api::auth::hash("abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

async fn send(app: &Router, method: &str, uri: &str, body: Option<Value>) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json");
    let body = body.map_or_else(Body::empty, |b| Body::from(b.to_string()));
    let response = app
        .clone()
        .oneshot(request.body(body).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, json)
}

async fn create(app: &Router, uri: &str, body: Value) -> i64 {
    let (status, created) = send(app, "POST", uri, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    created["id"].as_i64().unwrap()
}

async fn month(app: &Router, month: &str) -> Value {
    let (status, view) = send(app, "GET", &format!("/api/months/{month}"), None).await;
    assert_eq!(status, StatusCode::OK, "{view}");
    view
}

fn names(view: &Value, list: &str) -> Vec<String> {
    view[list]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["name"].as_str().unwrap().to_owned())
        .collect()
}

fn salary() -> Value {
    json!({"name": "Salário", "amount_cents": 1_000_000, "kind": "fixed", "start_month": "2026-12"})
}

fn expense(kind: &str, name: &str, cents: i64, placement: Value) -> Value {
    let mut body = json!({"name": name, "amount_cents": cents, "kind": kind,
                          "payment": "credit", "category_id": 17});
    body.as_object_mut()
        .unwrap()
        .extend(placement.as_object().unwrap().clone());
    body
}

fn installment(name: &str, label: (i64, i64)) -> impl Fn(&Value) -> bool {
    let name = name.to_owned();
    move |item: &Value| {
        item["name"] == name.as_str()
            && item["installment"] == json!({"number": label.0, "total": label.1, "prepaid": 0})
    }
}

#[tokio::test]
async fn month_view_expands_series_and_summary() {
    let app = test_app().await;
    create(&app, "/api/incomes", salary()).await;
    create(
        &app,
        "/api/incomes",
        json!({"name": "13º", "amount_cents": 500_000, "kind": "variable",
               "month": "2026-12", "date": "2026-12-20"}),
    )
    .await;
    let (status, _) = send(
        &app,
        "PUT",
        "/api/goals/2026-12",
        Some(json!({"savings_goal_cents": 300_000})),
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    for body in [
        expense(
            "recurring",
            "Academia",
            12_990,
            json!({"start_month": "2026-12"}),
        ),
        expense(
            "installment",
            "Pneus",
            31_250,
            json!({"start_month": "2026-12", "installments": 12}),
        ),
        expense(
            "one_off",
            "Mercado",
            23_040,
            json!({"month": "2026-12", "date": "2026-12-01"}),
        ),
        expense(
            "one_off",
            "Cashback",
            -1_530,
            json!({"month": "2026-12", "date": "2026-12-01"}),
        ),
        expense(
            "estimate",
            "Combustível",
            30_000,
            json!({"start_month": "2027-01"}),
        ),
    ] {
        create(&app, "/api/expenses", body).await;
    }

    let december = month(&app, "2026-12").await;
    assert_eq!(names(&december, "incomes"), ["Salário", "13º"]);
    assert_eq!(
        names(&december, "expenses"),
        ["Academia", "Pneus", "Mercado", "Cashback"]
    );
    assert_eq!(
        december["summary"],
        json!({"income_cents": 1_500_000, "fixed_income_cents": 1_000_000, "released_cents": 0,
               "savings_goal_cents": 300_000, "limit_cents": 700_000, "spent_cents": 65_750,
               "planned_cents": 0, "remaining_cents": 634_250})
    );

    let february = month(&app, "2027-02").await;
    assert_eq!(
        names(&february, "expenses"),
        ["Academia", "Pneus", "Combustível"]
    );
    assert_eq!(february["summary"]["spent_cents"], 12_990 + 31_250 + 30_000);
    let expenses = february["expenses"].as_array().unwrap();
    assert!(expenses.iter().any(installment("Pneus", (3, 12))));

    let march = month(&app, "2027-03").await;
    assert_eq!(names(&march, "incomes"), ["Salário"]);
    assert_eq!(march["summary"]["limit_cents"], 700_000);

    assert_eq!(
        names(&month(&app, "2027-12").await, "expenses"),
        ["Academia", "Combustível"]
    );
    let november = month(&app, "2026-11").await;
    assert!(names(&november, "incomes").is_empty());
    assert!(names(&november, "expenses").is_empty());
}

#[tokio::test]
async fn variable_income_released_goes_to_limit() {
    let app = test_app().await;
    create(&app, "/api/incomes", salary()).await;
    send(
        &app,
        "PUT",
        "/api/goals/2026-12",
        Some(json!({"savings_goal_cents": 500_000})),
    )
    .await;
    let id = create(
        &app,
        "/api/incomes",
        json!({"name": "13º", "amount_cents": 1_000_000, "kind": "variable",
               "month": "2026-12", "date": "2026-12-20", "released_cents": 200_000}),
    )
    .await;
    let december = month(&app, "2026-12").await;
    assert_eq!(december["incomes"][1]["released_cents"], 200_000);
    assert_eq!(
        december["summary"],
        json!({"income_cents": 2_000_000, "fixed_income_cents": 1_000_000,
               "released_cents": 200_000, "savings_goal_cents": 500_000, "limit_cents": 700_000,
               "spent_cents": 0, "planned_cents": 0, "remaining_cents": 700_000})
    );

    let (status, edited) = send(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2026-12"),
        Some(json!({"name": "13º", "amount_cents": 1_000_000, "released_cents": 300_000})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(
        month(&app, "2026-12").await["summary"]["limit_cents"],
        800_000
    );

    let (status, edited) = send(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2026-12"),
        Some(json!({"name": "13º", "amount_cents": 900_000})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["released_cents"], 300_000);

    let mut bonus = salary();
    bonus["released_cents"] = json!(50_000);
    create(&app, "/api/incomes", bonus).await;
    let december = month(&app, "2026-12").await;
    assert_eq!(december["incomes"][2]["released_cents"], 0);
    assert_eq!(december["summary"]["limit_cents"], 1_800_000);
}

#[tokio::test]
async fn migration_keeps_existing_variable_income_whole() {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    let mut before = sqlx::migrate!();
    before.migrations = before.migrations[..2].to_vec().into();
    before.run(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO incomes (name, amount_cents, kind, month, date)
         VALUES ('PLR', 300000, 'variable', '2026-12', '2026-12-10')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::migrate!().run(&pool).await.unwrap();

    let december = month(&authed(pool).await, "2026-12").await;
    assert_eq!(december["incomes"][0]["released_cents"], 300_000);
    assert_eq!(december["summary"]["limit_cents"], 300_000);
}

#[tokio::test]
async fn planned_expense_stays_out_of_spent() {
    let app = test_app().await;
    create(&app, "/api/incomes", salary()).await;
    let mut iphone = expense(
        "one_off",
        "iPhone",
        500_000,
        json!({"month": "2026-12", "date": "2026-12-05"}),
    );
    iphone["planned"] = json!(true);
    create(&app, "/api/expenses", iphone).await;
    let rent = create(
        &app,
        "/api/expenses",
        expense(
            "recurring",
            "Aluguel",
            100_000,
            json!({"start_month": "2026-12"}),
        ),
    )
    .await;

    let december = month(&app, "2026-12").await;
    assert_eq!(december["expenses"][0]["planned"], true);
    assert_eq!(december["expenses"][1]["planned"], false);
    assert_eq!(december["summary"]["spent_cents"], 100_000);
    assert_eq!(december["summary"]["planned_cents"], 500_000);
    assert_eq!(december["summary"]["remaining_cents"], 900_000);

    let (status, edited) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{rent}?month=2027-02"),
        Some(
            json!({"name": "Aluguel", "amount_cents": 100_000, "payment": "credit",
                    "category_id": 17, "planned": true}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    let january = month(&app, "2027-01").await;
    assert_eq!(january["expenses"][0]["planned"], false);
    assert_eq!(january["summary"]["spent_cents"], 100_000);
    let february = month(&app, "2027-02").await;
    assert_eq!(february["expenses"][0]["planned"], true);
    assert_eq!(february["summary"]["planned_cents"], 100_000);

    let id = february["expenses"][0]["id"].as_i64().unwrap();
    let (status, edited) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2027-02"),
        Some(
            json!({"name": "Aluguel", "amount_cents": 110_000, "payment": "credit",
                    "category_id": 17}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    assert_eq!(edited["planned"], true);
}

#[tokio::test]
async fn empty_month_is_ok() {
    let app = test_app().await;
    let view = month(&app, "2030-01").await;
    assert_eq!(view["month"], "2030-01");
    assert_eq!(view["summary"]["remaining_cents"], 0);
    assert_eq!(view["incomes"], json!([]));
    assert_eq!(view["expenses"], json!([]));
}

#[tokio::test]
async fn patch_series_applies_from_month() {
    let app = test_app().await;
    let id = create(&app, "/api/incomes", salary()).await;

    let (status, edited) = send(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2027-02"),
        Some(json!({"name": "Salário", "amount_cents": 1_100_000})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{edited}");

    assert_eq!(
        month(&app, "2027-01").await["incomes"][0]["amount_cents"],
        1_000_000
    );
    assert_eq!(
        month(&app, "2027-02").await["incomes"][0]["amount_cents"],
        1_100_000
    );
    assert_eq!(
        month(&app, "2027-02").await["incomes"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    let id = create(
        &app,
        "/api/expenses",
        expense(
            "recurring",
            "Spotify",
            2_190,
            json!({"start_month": "2026-12"}),
        ),
    )
    .await;
    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2027-02"),
        Some(json!({"name": "Spotify", "amount_cents": 2_390, "payment": "debit", "category_id": 13})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let january = &month(&app, "2027-01").await["expenses"][0];
    assert_eq!(january["amount_cents"], 2_190);
    assert_eq!(january["payment"], "credit");
    let february = month(&app, "2027-02").await;
    assert_eq!(february["expenses"].as_array().unwrap().len(), 1);
    assert_eq!(february["expenses"][0]["amount_cents"], 2_390);
    assert_eq!(february["expenses"][0]["category_id"], 13);
}

#[tokio::test]
async fn delete_series_ends_previous_month() {
    let app = test_app().await;
    let id = create(&app, "/api/incomes", salary()).await;

    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/incomes/{id}?month=2027-02"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(names(&month(&app, "2027-01").await, "incomes"), ["Salário"]);
    assert!(names(&month(&app, "2027-02").await, "incomes").is_empty());

    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/incomes/{id}?month=2026-12"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(names(&month(&app, "2026-12").await, "incomes").is_empty());

    let id = create(
        &app,
        "/api/expenses",
        expense(
            "recurring",
            "Academia",
            12_990,
            json!({"start_month": "2026-12"}),
        ),
    )
    .await;
    send(
        &app,
        "DELETE",
        &format!("/api/expenses/{id}?month=2027-02"),
        None,
    )
    .await;
    assert_eq!(
        names(&month(&app, "2027-01").await, "expenses"),
        ["Academia"]
    );
    assert!(names(&month(&app, "2027-02").await, "expenses").is_empty());
}

#[tokio::test]
async fn installment_patch_and_delete_whole_purchase() {
    let app = test_app().await;
    let id = create(
        &app,
        "/api/expenses",
        expense(
            "installment",
            "Fone",
            8_990,
            json!({"start_month": "2026-12", "installments": 10}),
        ),
    )
    .await;

    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2027-02"),
        Some(
            json!({"name": "Fone", "amount_cents": 9_990, "payment": "credit",
                    "category_id": 9, "installments": 4}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let december = &month(&app, "2026-12").await["expenses"][0];
    assert_eq!(december["amount_cents"], 9_990);
    assert_eq!(
        december["installment"],
        json!({"number": 1, "total": 4, "prepaid": 0})
    );
    assert!(names(&month(&app, "2027-04").await, "expenses").is_empty());

    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2027-02"),
        Some(
            json!({"name": "Fone", "amount_cents": 9_990, "payment": "credit",
                    "category_id": 9, "start_month": "2027-01"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(names(&month(&app, "2026-12").await, "expenses").is_empty());
    assert_eq!(
        month(&app, "2027-04").await["expenses"][0]["installment"],
        json!({"number": 4, "total": 4, "prepaid": 0})
    );

    send(
        &app,
        "DELETE",
        &format!("/api/expenses/{id}?month=2027-02"),
        None,
    )
    .await;
    assert!(names(&month(&app, "2027-01").await, "expenses").is_empty());
}

#[tokio::test]
async fn one_off_patch_and_delete_directly() {
    let app = test_app().await;
    let id = create(
        &app,
        "/api/expenses",
        expense(
            "one_off",
            "Farmácia",
            4_870,
            json!({"month": "2026-12", "date": "2026-12-02"}),
        ),
    )
    .await;
    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2026-12"),
        Some(
            json!({"name": "Farmácia", "amount_cents": 4_870, "payment": "debit",
                    "category_id": 8, "month": "2027-01", "date": "2026-12-31"}),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(names(&month(&app, "2026-12").await, "expenses").is_empty());
    assert_eq!(
        month(&app, "2027-01").await["expenses"][0]["payment"],
        "debit"
    );

    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2027-01"),
        Some(json!({"name": "Farmácia", "amount_cents": 5_000, "payment": "debit", "category_id": 8})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let kept = &month(&app, "2027-01").await["expenses"][0];
    assert_eq!(kept["amount_cents"], 5_000);
    assert_eq!(kept["date"], "2026-12-31");

    send(
        &app,
        "DELETE",
        &format!("/api/expenses/{id}?month=2027-01"),
        None,
    )
    .await;
    assert!(names(&month(&app, "2027-01").await, "expenses").is_empty());
}

#[tokio::test]
async fn variable_income_patch_and_delete_directly() {
    let app = test_app().await;
    let id = create(
        &app,
        "/api/incomes",
        json!({"name": "PLR", "amount_cents": 200_000, "kind": "variable",
               "month": "2026-12", "date": "2026-12-10"}),
    )
    .await;
    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2026-12"),
        Some(json!({"name": "PLR", "amount_cents": 250_000, "date": "2026-12-11"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let income = &month(&app, "2026-12").await["incomes"][0];
    assert_eq!(income["amount_cents"], 250_000);
    assert_eq!(income["date"], "2026-12-11");

    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2026-12"),
        Some(json!({"name": "PLR", "amount_cents": 250_000, "month": "2027-01"})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(names(&month(&app, "2026-12").await, "incomes").is_empty());
    let income = &month(&app, "2027-01").await["incomes"][0];
    assert_eq!(income["date"], "2026-12-11");
    let id = income["id"].as_i64().unwrap();

    send(
        &app,
        "DELETE",
        &format!("/api/incomes/{id}?month=2027-01"),
        None,
    )
    .await;
    assert!(names(&month(&app, "2027-01").await, "incomes").is_empty());
}

#[tokio::test]
async fn patch_series_at_start_month_replaces_it() {
    let app = test_app().await;
    let id = create(&app, "/api/incomes", salary()).await;
    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2026-12"),
        Some(json!({"name": "Salário", "amount_cents": 1_100_000})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let december = month(&app, "2026-12").await;
    assert_eq!(names(&december, "incomes"), ["Salário"]);
    assert_eq!(december["incomes"][0]["amount_cents"], 1_100_000);

    let id = create(
        &app,
        "/api/expenses",
        expense(
            "estimate",
            "Gasolina",
            30_000,
            json!({"start_month": "2026-12"}),
        ),
    )
    .await;
    let (status, _) = send(
        &app,
        "PATCH",
        &format!("/api/expenses/{id}?month=2026-12"),
        Some(json!({"name": "Gasolina", "amount_cents": 35_000, "payment": "debit", "category_id": 1})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let december = month(&app, "2026-12").await;
    assert_eq!(names(&december, "expenses"), ["Gasolina"]);
    assert_eq!(december["expenses"][0]["amount_cents"], 35_000);

    send(
        &app,
        "DELETE",
        &format!("/api/expenses/{id}?month=2026-12"),
        None,
    )
    .await;
    assert!(names(&month(&app, "2030-01").await, "expenses").is_empty());
}

#[tokio::test]
async fn ended_series_cannot_change_after_its_end() {
    let app = test_app().await;
    let income = create(&app, "/api/incomes", salary()).await;
    let recurring = create(
        &app,
        "/api/expenses",
        expense(
            "recurring",
            "Academia",
            12_990,
            json!({"start_month": "2026-12"}),
        ),
    )
    .await;
    for path in [
        format!("/api/incomes/{income}"),
        format!("/api/expenses/{recurring}"),
    ] {
        let (status, _) = send(&app, "DELETE", &format!("{path}?month=2027-02"), None).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let message = "O lançamento não está ativo neste mês.";
        assert_422(
            &app,
            "DELETE",
            &format!("{path}?month=2027-03"),
            None,
            message,
        )
        .await;
    }
    let body =
        json!({"name": "Salário", "amount_cents": 1, "payment": "credit", "category_id": 17});
    let message = "O lançamento não está ativo neste mês.";
    for path in [
        format!("/api/incomes/{income}?month=2027-03"),
        format!("/api/expenses/{recurring}?month=2027-03"),
    ] {
        assert_422(&app, "PATCH", &path, Some(body.clone()), message).await;
    }
    let january = month(&app, "2027-01").await;
    assert_eq!(names(&january, "incomes"), ["Salário"]);
    assert_eq!(names(&january, "expenses"), ["Academia"]);
    let march = month(&app, "2027-03").await;
    assert!(names(&march, "incomes").is_empty());
    assert!(names(&march, "expenses").is_empty());
}

#[tokio::test]
async fn database_error_returns_500() {
    let pool = api::db::connect("sqlite::memory:").await.unwrap();
    let app = authed(pool.clone()).await;
    pool.close().await;
    let (status, error) = send(&app, "GET", "/api/months/2026-12", None).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(error["message"], "Erro interno.");
}

async fn assert_422(app: &Router, method: &str, uri: &str, body: Option<Value>, message: &str) {
    let (status, error) = send(app, method, uri, body).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{uri}: {error}");
    assert_eq!(error["message"], message);
}

const RELEASED_OUT_OF_RANGE: &str = "O valor liberado deve estar entre 0 e o valor da entrada.";

#[tokio::test]
async fn validation_returns_422() {
    let app = test_app().await;
    let income = |patch: Value| {
        let mut body = salary();
        body.as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
        Some(body)
    };
    let cases = [
        (json!({"name": "  "}), "O nome não pode ficar vazio."),
        (json!({"amount_cents": 0}), "O valor não pode ser zero."),
        (
            json!({"start_month": "2026-13"}),
            "Mês inválido: use AAAA-MM.",
        ),
        (json!({"start_month": null}), "Informe o mês."),
        (
            json!({"end_month": "2026-11"}),
            "O mês final não pode ser antes do inicial.",
        ),
        (
            json!({"kind": "variable", "month": "2026-12", "date": "03/12/2026"}),
            "Data inválida: use AAAA-MM-DD.",
        ),
        (
            json!({"kind": "variable", "month": "2026-12", "date": "2026-12-03",
                   "released_cents": -1}),
            RELEASED_OUT_OF_RANGE,
        ),
        (
            json!({"kind": "variable", "month": "2026-12", "date": "2026-12-03",
                   "released_cents": 1_000_001}),
            RELEASED_OUT_OF_RANGE,
        ),
    ];
    for (patch, message) in cases {
        assert_422(&app, "POST", "/api/incomes", income(patch), message).await;
    }
    let expense_cases = [
        (
            json!({"installments": 0}),
            "O número de parcelas deve ser pelo menos 1.",
        ),
        (
            json!({"installments": null}),
            "O número de parcelas deve ser pelo menos 1.",
        ),
        (json!({"category_id": 99}), "Categoria inexistente."),
        (json!({"amount_cents": 0}), "O valor não pode ser zero."),
    ];
    for (patch, message) in expense_cases {
        let mut body = expense(
            "installment",
            "Pneus",
            31_250,
            json!({"start_month": "2026-12", "installments": 4}),
        );
        body.as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
        assert_422(&app, "POST", "/api/expenses", Some(body), message).await;
    }
    assert_422(
        &app,
        "GET",
        "/api/months/dezembro",
        None,
        "Mês inválido: use AAAA-MM.",
    )
    .await;
    let variable = income(
        json!({"kind": "variable", "month": "2026-12", "date": "2026-12-03",
                                 "released_cents": 1_000_000}),
    );
    let id = create(&app, "/api/incomes", variable.unwrap()).await;
    assert_422(
        &app,
        "PATCH",
        &format!("/api/incomes/{id}?month=2026-12"),
        Some(json!({"name": "PLR", "amount_cents": 999_999})),
        RELEASED_OUT_OF_RANGE,
    )
    .await;
    assert_422(
        &app,
        "PUT",
        "/api/goals/2026-1",
        Some(json!({"savings_goal_cents": 1})),
        "Mês inválido: use AAAA-MM.",
    )
    .await;
}

#[tokio::test]
async fn unknown_id_returns_404() {
    let app = test_app().await;
    let income = json!({"name": "Salário", "amount_cents": 1});
    let expense =
        json!({"name": "Spotify", "amount_cents": 1, "payment": "credit", "category_id": 17});
    let cases = [
        ("PATCH", "/api/incomes/99?month=2026-12", Some(income)),
        ("DELETE", "/api/incomes/99?month=2026-12", None),
        ("PATCH", "/api/expenses/99?month=2026-12", Some(expense)),
        ("DELETE", "/api/expenses/99?month=2026-12", None),
    ];
    for (method, uri, body) in cases {
        let (status, error) = send(&app, method, uri, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
        assert_eq!(error["message"], "Lançamento não encontrado.");
    }
}

async fn notebook(app: &Router) -> i64 {
    create(
        app,
        "/api/expenses",
        expense(
            "installment",
            "Notebook",
            45_000,
            json!({"start_month": "2026-12", "installments": 12}),
        ),
    )
    .await
}

fn prepayment(month: &str, count: i64, discount_cents: i64) -> Option<Value> {
    Some(json!({"month": month, "count": count, "discount_cents": discount_cents}))
}

#[tokio::test]
async fn prepayment_changes_month_view_and_can_be_undone() {
    let app = test_app().await;
    let id = notebook(&app).await;
    let (status, created) = send(
        &app,
        "POST",
        &format!("/api/expenses/{id}/prepayments"),
        prepayment("2027-02", 4, 4_000),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    assert_eq!(created["expense_id"], id);
    assert_eq!(created["month"], "2027-02");
    let prepayment_id = created["id"].as_i64().unwrap();

    let february = month(&app, "2027-02").await;
    let item = &february["expenses"][0];
    assert_eq!(
        item["installment"],
        json!({"number": 3, "total": 12, "prepaid": 4})
    );
    assert_eq!(
        item["prepayment"],
        json!({"id": prepayment_id, "count": 4, "discount_cents": 4_000, "amount_cents": 176_000})
    );
    assert_eq!(february["summary"]["spent_cents"], 221_000);
    let march = &month(&app, "2027-03").await["expenses"][0];
    assert_eq!(
        march["installment"],
        json!({"number": 4, "total": 12, "prepaid": 4})
    );
    assert_eq!(march["prepayment"], Value::Null);
    assert_eq!(
        month(&app, "2027-07").await["expenses"][0]["installment"]["number"],
        8
    );
    assert!(names(&month(&app, "2027-08").await, "expenses").is_empty());

    let (status, _) = send(
        &app,
        "DELETE",
        &format!("/api/prepayments/{prepayment_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let february = month(&app, "2027-02").await;
    assert_eq!(february["expenses"][0]["prepayment"], Value::Null);
    assert_eq!(february["summary"]["spent_cents"], 45_000);
    assert!(month(&app, "2027-08").await["expenses"][0]["installment"].is_object());
}

#[tokio::test]
async fn prepayment_validation_returns_422() {
    let app = test_app().await;
    let id = notebook(&app).await;
    let one_off = create(
        &app,
        "/api/expenses",
        expense(
            "one_off",
            "Mercado",
            23_040,
            json!({"month": "2027-02", "date": "2027-02-01"}),
        ),
    )
    .await;
    let uri = format!("/api/expenses/{id}/prepayments");
    create(&app, &uri, prepayment("2027-05", 2, 0).unwrap()).await;
    let no_installment = "Não há parcela desta compra neste mês.";
    let cases = [
        (one_off, prepayment("2027-02", 1, 0), no_installment),
        (id, prepayment("2026-11", 1, 0), no_installment),
        (id, prepayment("2027-12", 1, 0), no_installment),
        (
            id,
            prepayment("2027-02", 0, 0),
            "A quantidade deve ser pelo menos 1.",
        ),
        (
            id,
            prepayment("2027-02", 10, 0),
            "Não sobram parcelas suficientes para antecipar.",
        ),
        (
            id,
            prepayment("2027-02", i64::MAX, 0),
            "Não sobram parcelas suficientes para antecipar.",
        ),
        (
            id,
            prepayment("2027-02", 1, -1),
            "O desconto deve ser entre zero e o valor antecipado.",
        ),
        (
            id,
            prepayment("2027-02", 1, 45_000),
            "O desconto deve ser entre zero e o valor antecipado.",
        ),
        (
            id,
            prepayment("2027-05", 1, 0),
            "Já existe uma antecipação desta compra neste mês.",
        ),
        (
            id,
            prepayment("2027-02", 6, 0),
            "Uma antecipação planejada depois deixaria de caber.",
        ),
        (
            id,
            prepayment("2027-13", 1, 0),
            "Mês inválido: use AAAA-MM.",
        ),
    ];
    for (expense_id, body, message) in cases {
        let uri = format!("/api/expenses/{expense_id}/prepayments");
        assert_422(&app, "POST", &uri, body, message).await;
    }

    for (method, uri, body) in [
        (
            "POST",
            "/api/expenses/99/prepayments",
            prepayment("2027-02", 1, 0),
        ),
        ("DELETE", "/api/prepayments/99", None),
    ] {
        let (status, _) = send(&app, method, uri, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
    }
}

#[tokio::test]
async fn installment_with_prepayment_blocks_changing_installments() {
    let app = test_app().await;
    let id = notebook(&app).await;
    create(
        &app,
        &format!("/api/expenses/{id}/prepayments"),
        prepayment("2027-02", 4, 4_000).unwrap(),
    )
    .await;
    let uri = format!("/api/expenses/{id}?month=2027-02");
    let update = |patch: Value| {
        let mut body = json!({"name": "Notebook", "amount_cents": 45_000, "payment": "credit", "category_id": 9});
        body.as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
        Some(body)
    };
    let message = "Desfaça as antecipações antes de mudar as parcelas.";
    assert_422(
        &app,
        "PATCH",
        &uri,
        update(json!({"installments": 10})),
        message,
    )
    .await;
    assert_422(
        &app,
        "PATCH",
        &uri,
        update(json!({"start_month": "2027-01"})),
        message,
    )
    .await;
    assert_422(
        &app,
        "PATCH",
        &uri,
        update(json!({"amount_cents": 1_000})),
        "O desconto deve ser entre zero e o valor antecipado.",
    )
    .await;
    assert_422(
        &app,
        "PATCH",
        &uri,
        update(json!({"amount_cents": i64::MAX})),
        "O desconto deve ser entre zero e o valor antecipado.",
    )
    .await;

    let unchanged = json!({"installments": 12, "start_month": "2026-12", "amount_cents": 50_000});
    let (status, _) = send(&app, "PATCH", &uri, update(unchanged)).await;
    assert_eq!(status, StatusCode::OK);
    let february = &month(&app, "2027-02").await["expenses"][0];
    assert_eq!(february["prepayment"]["amount_cents"], 196_000);

    let (status, _) = send(&app, "DELETE", &uri, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(names(&month(&app, "2027-02").await, "expenses").is_empty());
    // O SQLite reusa o id da compra apagada: sem o cascade, a antecipação voltaria.
    assert_eq!(notebook(&app).await, id);
    assert_eq!(
        month(&app, "2027-02").await["expenses"][0]["prepayment"],
        Value::Null
    );
}

#[tokio::test]
async fn lists_categories() {
    let app = test_app().await;
    let (status, categories) = send(&app, "GET", "/api/categories", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(categories.as_array().unwrap().len(), 17);
    assert_eq!(
        categories[16],
        json!({"id": 17, "emoji": "❔", "name": "Outros"})
    );
}

#[tokio::test]
async fn trends_returns_window_ending_at_to() {
    let app = test_app().await;
    create(&app, "/api/incomes", salary()).await;
    create(
        &app,
        "/api/expenses",
        expense(
            "one_off",
            "Mercado",
            23_040,
            json!({"month": "2027-01", "date": "2027-01-05"}),
        ),
    )
    .await;

    let (status, series) = send(&app, "GET", "/api/trends?to=2027-02&months=12", None).await;
    assert_eq!(status, StatusCode::OK, "{series}");
    let months: Vec<&str> = series
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["month"].as_str().unwrap())
        .collect();
    assert_eq!(months, ["2026-12", "2027-01", "2027-02"]);
    assert_eq!(series[1]["summary"]["spent_cents"], 23_040);
    assert_eq!(series[1]["kinds"]["one_off"], 23_040);
    assert_eq!(
        series[1]["categories"],
        json!([{"category_id": 17, "cents": 23_040}])
    );

    let (status, default_window) = send(&app, "GET", "/api/trends?to=2027-02", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(default_window, series);
}

#[tokio::test]
async fn trends_rejects_invalid_month_and_window() {
    let app = test_app().await;
    assert_422(
        &app,
        "GET",
        "/api/trends?to=2026-13",
        None,
        "Mês inválido: use AAAA-MM.",
    )
    .await;
    for months in [0, 121] {
        let uri = format!("/api/trends?to=2026-12&months={months}");
        assert_422(&app, "GET", &uri, None, "Informe de 1 a 120 meses.").await;
    }
    let (status, _) = send(&app, "GET", "/api/trends?to=2026-12&months=120", None).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn trends_requires_api_key() {
    let (app, _) = bare_app().await;
    assert_eq!(
        status_with(&app, "/api/trends?to=2026-12", None).await,
        StatusCode::UNAUTHORIZED
    );
}

#[test]
fn openapi_json_is_up_to_date() {
    let committed = std::fs::read_to_string("openapi.json").unwrap_or_default();
    assert_eq!(
        committed.trim_end(),
        api::openapi().to_pretty_json().unwrap(),
        "regenere com: cargo run --bin openapi > openapi.json"
    );
}

/// App sobre um banco em arquivo: a conexão read-only do `query` não enxerga o `:memory:`.
async fn file_app() -> Router {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let path = std::env::temp_dir().join(format!("buck-kit-test-{}-{n}.db", std::process::id()));
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
    }
    let url = format!("sqlite://{}?mode=rwc", path.display());
    authed(api::db::connect(&url).await.unwrap()).await
}

async fn query(app: &Router, sql: &str) -> (StatusCode, Value) {
    send(app, "POST", "/api/query", Some(json!({ "sql": sql }))).await
}

#[tokio::test]
async fn query_returns_columns_and_native_values() {
    let app = file_app().await;
    let placement = json!({"month": "2027-01", "date": "2027-01-05"});
    create(
        &app,
        "/api/expenses",
        expense("one_off", "Mercado", 23_040, placement),
    )
    .await;
    let (status, result) = query(
        &app,
        "SELECT id, name, amount_cents, end_month, 1.5 AS ratio, x'CAFE' AS raw FROM expenses",
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(
        result,
        json!({
            "columns": ["id", "name", "amount_cents", "end_month", "ratio", "raw"],
            "rows": [[1, "Mercado", 23_040, null, 1.5, "cafe"]],
            "truncated": false,
        })
    );
}

#[tokio::test]
async fn query_truncates_after_500_rows() {
    let app = file_app().await;
    let counting =
        "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT x FROM n";
    let (status, result) = query(&app, &format!("{counting} LIMIT 501")).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["rows"].as_array().unwrap().len(), 500);
    assert_eq!(result["rows"][499], json!([500]));
    assert_eq!(result["truncated"], true);
    let (_, exact) = query(&app, &format!("{counting} LIMIT 500")).await;
    assert_eq!(exact["rows"].as_array().unwrap().len(), 500);
    assert_eq!(exact["truncated"], false);
}

/// Lê em stream e para na linha 501: uma série sem fim não é carregada inteira.
#[tokio::test]
async fn query_stops_reading_after_the_limit() {
    let app = file_app().await;
    let endless = "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT x FROM n";
    let (status, result) =
        tokio::time::timeout(std::time::Duration::from_secs(10), query(&app, endless))
            .await
            .expect("a query sem fim deveria parar no limite");
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["rows"].as_array().unwrap().len(), 500);
    assert_eq!(result["truncated"], true);
}

#[tokio::test]
async fn query_rejects_writes_and_keeps_data() {
    let app = file_app().await;
    let placement = json!({"month": "2027-01", "date": "2027-01-05"});
    create(
        &app,
        "/api/expenses",
        expense("one_off", "Mercado", 23_040, placement),
    )
    .await;
    let other = std::env::temp_dir().join(format!("buck-kit-attach-{}.db", std::process::id()));
    let writes = [
        "INSERT INTO categories (id, emoji, name) VALUES (99, 'x', 'x')".to_owned(),
        "DELETE FROM expenses".to_owned(),
        "DROP TABLE expenses".to_owned(),
        "PRAGMA journal_mode=delete".to_owned(),
        format!("ATTACH DATABASE '{}' AS x", other.display()),
        "SELECT 1; DELETE FROM expenses".to_owned(),
    ];
    for sql in writes {
        let (status, error) = query(&app, &sql).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{sql}: {error}");
        assert!(!error["message"].as_str().unwrap().is_empty(), "{sql}");
    }
    assert_eq!(
        names(&month(&app, "2027-01").await, "expenses"),
        ["Mercado"]
    );
    let (_, journal) = query(&app, "PRAGMA journal_mode").await;
    assert_eq!(journal["rows"], json!([["wal"]]));
}

#[tokio::test]
async fn query_rejects_invalid_or_empty_sql() {
    let app = file_app().await;
    let (status, error) = query(&app, "SELEC 1").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        error["message"].as_str().unwrap().contains("syntax error"),
        "{error}"
    );
    assert_422(
        &app,
        "POST",
        "/api/query",
        Some(json!({"sql": "  "})),
        "Informe o SQL.",
    )
    .await;
    let (status, _) = send(&app, "POST", "/api/query", Some(json!({}))).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn query_requires_api_key() {
    let (app, _) = bare_app().await;
    let request = Request::builder()
        .method("POST")
        .uri("/api/query")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"sql": "SELECT 1"}"#))
        .unwrap();
    assert_eq!(
        app.oneshot(request).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
}

fn table<'a>(schema: &'a Value, name: &str) -> &'a Value {
    schema["tables"]
        .as_array()
        .unwrap()
        .iter()
        .find(|table| table["name"] == name)
        .unwrap_or_else(|| panic!("tabela {name} ausente"))
}

#[tokio::test]
async fn schema_lists_domain_tables_with_columns_and_guide() {
    let app = test_app().await;
    let (status, schema) = send(&app, "GET", "/api/schema", None).await;
    assert_eq!(status, StatusCode::OK, "{schema}");
    let expenses = table(&schema, "expenses");
    assert!(expenses["columns"].as_array().unwrap().contains(&json!({
        "name": "planned", "type": "BOOLEAN", "not_null": true, "primary_key": false,
        "default": "0",
    })));
    assert!(expenses["columns"].as_array().unwrap().contains(&json!({
        "name": "id", "type": "INTEGER", "not_null": false, "primary_key": true,
        "default": null,
    })));
    assert_eq!(
        expenses["foreign_keys"],
        json!([{"column": "category_id", "table": "categories", "references": "id"}])
    );
    assert!(schema["guide"].as_str().unwrap().contains("centavos"));
}

#[tokio::test]
async fn schema_hides_api_keys_and_migrations() {
    let app = test_app().await;
    let (_, schema) = send(&app, "GET", "/api/schema", None).await;
    let tables: Vec<&str> = schema["tables"]
        .as_array()
        .unwrap()
        .iter()
        .map(|table| table["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        tables,
        [
            "categories",
            "expenses",
            "goals",
            "incomes",
            "installment_prepayments"
        ]
    );
}

/// Migration nova exige explicar a tabela e as colunas em `api/src/schema.md`.
#[tokio::test]
async fn schema_guide_covers_every_table_and_column() {
    let app = test_app().await;
    let (_, schema) = send(&app, "GET", "/api/schema", None).await;
    let guide = schema["guide"].as_str().unwrap();
    for table in schema["tables"].as_array().unwrap() {
        let name = table["name"].as_str().unwrap();
        assert!(
            guide.contains(&format!("## `{name}`")),
            "falta a seção de {name}"
        );
        let section = guide.split(&format!("## `{name}`")).nth(1).unwrap();
        let section = section.split("\n## ").next().unwrap();
        for column in table["columns"].as_array().unwrap() {
            let column = column["name"].as_str().unwrap();
            assert!(
                section.contains(&format!("`{column}`")),
                "falta a coluna {name}.{column}"
            );
        }
    }
}
