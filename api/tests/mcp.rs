use axum::Router;
use axum::body::Body;
use axum::http::header::AUTHORIZATION;
use axum::http::{HeaderValue, Request, StatusCode};
use axum::middleware::map_request;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;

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

/// Banco em arquivo: a tool `run_query` abre uma conexão read-only, que não enxerga o `:memory:`.
async fn file_app() -> Router {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let path = std::env::temp_dir().join(format!("buck-kit-mcp-{}-{n}.db", std::process::id()));
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
    }
    let url = format!("sqlite://{}?mode=rwc", path.display());
    authed(api::db::connect(&url).await.unwrap()).await
}

fn mcp_request(method: &str, params: Value) -> Request<Body> {
    let body = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    Request::builder()
        .method("POST")
        .uri("/mcp")
        .header("host", "localhost")
        .header("content-type", "application/json")
        .header("accept", "application/json, text/event-stream")
        .body(Body::from(body.to_string()))
        .unwrap()
}

/// Manda um request JSON-RPC e devolve a resposta inteira (`result` ou `error`).
async fn rpc(app: &Router, method: &str, params: Value) -> Value {
    let response = app
        .clone()
        .oneshot(mcp_request(method, params))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap_or_else(|_| panic!("{}", String::from_utf8_lossy(&bytes)))
}

async fn call(app: &Router, tool: &str, arguments: Value) -> Value {
    let response = rpc(
        app,
        "tools/call",
        json!({"name": tool, "arguments": arguments}),
    )
    .await;
    response["result"].clone()
}

/// O JSON devolvido pela tool, que vem como texto.
fn tool_json(result: &Value) -> Value {
    serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
}

#[tokio::test]
async fn mcp_requires_api_key() {
    let pool = api::db::connect("sqlite::memory:").await.unwrap();
    let app = api::app(pool);
    let unauthenticated = mcp_request("tools/list", json!({}));
    assert_eq!(
        app.clone().oneshot(unauthenticated).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    let mut wrong_key = mcp_request("tools/list", json!({}));
    wrong_key
        .headers_mut()
        .insert(AUTHORIZATION, HeaderValue::from_static("Bearer wrong"));
    assert_eq!(
        app.oneshot(wrong_key).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn initialize_advertises_tools() {
    let app = authed(api::db::connect("sqlite::memory:").await.unwrap()).await;
    let response = rpc(
        &app,
        "initialize",
        json!({
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "1"},
        }),
    )
    .await;
    let result = &response["result"];
    assert!(result["capabilities"]["tools"].is_object(), "{response}");
    assert_eq!(result["serverInfo"]["name"], "buck-kit");
    assert!(
        result["instructions"]
            .as_str()
            .unwrap()
            .contains("centavos")
    );
}

fn protected_operation_ids() -> Vec<String> {
    let openapi = serde_json::to_value(api::openapi()).unwrap();
    let mut ids: Vec<String> = openapi["paths"]
        .as_object()
        .unwrap()
        .values()
        .flat_map(|item| item.as_object().unwrap().values())
        .filter_map(|operation| operation["operationId"].as_str())
        .filter(|id| *id != "health")
        .map(str::to_owned)
        .collect();
    ids.sort();
    ids
}

#[tokio::test]
async fn lists_one_tool_per_protected_operation() {
    let app = authed(api::db::connect("sqlite::memory:").await.unwrap()).await;
    let response = rpc(&app, "tools/list", json!({})).await;
    let tools = response["result"]["tools"].as_array().unwrap().clone();
    let mut names: Vec<String> = tools
        .iter()
        .map(|tool| tool["name"].as_str().unwrap().to_owned())
        .collect();
    names.sort();
    assert_eq!(names, protected_operation_ids());
    assert!(names.contains(&"run_query".to_owned()));
    let tool = |name: &str| tools.iter().find(|t| t["name"] == name).unwrap().clone();
    for tool in &tools {
        assert!(!tool["description"].as_str().unwrap().is_empty(), "{tool}");
        assert_eq!(tool["inputSchema"]["type"], "object", "{tool}");
        let text = tool["inputSchema"].to_string();
        assert!(!text.contains("#/components/"), "{tool}");
    }
    let create_expense = tool("create_expense");
    assert_eq!(create_expense["inputSchema"]["required"], json!(["body"]));
    let body_ref = create_expense["inputSchema"]["properties"]["body"]["$ref"]
        .as_str()
        .unwrap();
    let def = body_ref.strip_prefix("#/$defs/").unwrap();
    assert!(create_expense["inputSchema"]["$defs"][def].is_object());
    let get_month = tool("get_month");
    assert_eq!(get_month["inputSchema"]["required"], json!(["month"]));
    let get_trends = tool("get_trends");
    assert_eq!(get_trends["inputSchema"]["required"], json!(["to"]));
    assert!(get_trends["inputSchema"]["properties"]["months"].is_object());
    assert!(
        tool("run_query")["description"]
            .as_str()
            .unwrap()
            .contains("só leitura")
    );
}

#[tokio::test]
async fn call_tool_runs_the_endpoint() {
    let app = authed(api::db::connect("sqlite::memory:").await.unwrap()).await;
    let body = json!({"name": "Mercado", "amount_cents": 23_040, "kind": "one_off",
                      "payment": "credit", "category_id": 17,
                      "month": "2027-01", "date": "2027-01-05"});
    let created = call(&app, "create_expense", json!({ "body": body })).await;
    assert_eq!(created["isError"], false, "{created}");
    assert_eq!(tool_json(&created)["name"], "Mercado");

    let view = call(&app, "get_month", json!({"month": "2027-01"})).await;
    assert_eq!(tool_json(&view)["expenses"][0]["name"], "Mercado");

    let trends = call(&app, "get_trends", json!({"to": "2027-01", "months": 1})).await;
    assert_eq!(tool_json(&trends).as_array().unwrap().len(), 1);
    assert_eq!(tool_json(&trends)[0]["summary"]["spent_cents"], 23_040);
}

#[tokio::test]
async fn call_run_query_returns_rows() {
    let app = file_app().await;
    let result = call(
        &app,
        "run_query",
        json!({"body": {"sql": "SELECT count(*) AS n FROM categories"}}),
    )
    .await;
    assert_eq!(
        tool_json(&result),
        json!({"columns": ["n"], "rows": [[17]], "truncated": false})
    );
}

#[tokio::test]
async fn validation_error_becomes_tool_error() {
    let app = authed(api::db::connect("sqlite::memory:").await.unwrap()).await;
    let body = json!({"name": " ", "amount_cents": 100, "kind": "one_off",
                      "payment": "credit", "category_id": 17,
                      "month": "2027-01", "date": "2027-01-05"});
    let result = call(&app, "create_expense", json!({ "body": body })).await;
    assert_eq!(result["isError"], true);
    assert_eq!(
        tool_json(&result)["message"],
        "O nome não pode ficar vazio."
    );
}

#[tokio::test]
async fn unknown_tool_is_an_error() {
    let app = authed(api::db::connect("sqlite::memory:").await.unwrap()).await;
    let response = rpc(&app, "tools/call", json!({"name": "nope", "arguments": {}})).await;
    assert!(response["error"].is_object(), "{response}");
    assert!(response.get("result").is_none());
}

#[tokio::test]
async fn arguments_are_url_encoded() {
    let app = authed(api::db::connect("sqlite::memory:").await.unwrap()).await;
    let view = call(&app, "get_month", json!({"month": "2027/01"})).await;
    assert_eq!(view["isError"], true, "{view}");
    assert_eq!(tool_json(&view)["message"], "Mês inválido: use AAAA-MM.");

    let trends = call(&app, "get_trends", json!({"to": "2027 01&months=1"})).await;
    assert_eq!(trends["isError"], true, "{trends}");
    assert_eq!(tool_json(&trends)["message"], "Mês inválido: use AAAA-MM.");
}
