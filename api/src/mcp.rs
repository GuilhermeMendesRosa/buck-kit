//! Servidor MCP (ADR 0018): cada operação de `http::router()` vira uma tool, gerada do
//! OpenAPI, e a chamada roda pelo próprio router. Nada aqui conhece rota específica.

use std::sync::Arc;

use axum::Router;
use axum::body::{Body, to_bytes};
use axum::http::{Method, Request};
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::transport::streamable_http_server::session::never::NeverSessionManager;
use rmcp::transport::{StreamableHttpServerConfig, StreamableHttpService};
use rmcp::{ErrorData, RoleServer, ServerHandler};
use serde_json::{Map, Value, json};
use sqlx::SqlitePool;
use tower::ServiceExt;

use crate::http;

/// Uma operação do OpenAPI exposta como tool.
struct ToolDef {
    tool: Tool,
    method: Method,
    path: String,
    path_params: Vec<String>,
    query_params: Vec<String>,
}

#[derive(Clone)]
pub struct Server {
    router: Router,
    tools: Arc<Vec<ToolDef>>,
}

/// `/mcp`: Streamable HTTP stateless, resposta JSON. A auth fica no layer de fora.
pub fn service(pool: SqlitePool) -> StreamableHttpService<Server, NeverSessionManager> {
    let (router, openapi) = http::router().split_for_parts();
    let openapi = serde_json::to_value(openapi).expect("openapi serializes");
    let server = Server {
        router: router.with_state(pool),
        tools: Arc::new(tools(&openapi)),
    };
    // A checagem de Host do rmcp é contra DNS rebinding em servidor local sem auth; aqui
    // quem protege é a API key, e o host de produção é o da VPS.
    let config = StreamableHttpServerConfig::default()
        .with_legacy_session_mode(false)
        .with_json_response(true)
        .disable_allowed_hosts();
    StreamableHttpService::new(
        move || Ok(server.clone()),
        Arc::new(NeverSessionManager::default()),
        config,
    )
}

fn tools(openapi: &Value) -> Vec<ToolDef> {
    let schemas = &openapi["components"]["schemas"];
    let mut tools = Vec::new();
    for (path, item) in openapi["paths"].as_object().into_iter().flatten() {
        for (method, operation) in item.as_object().into_iter().flatten() {
            tools.push(tool_def(path, method, operation, schemas));
        }
    }
    tools
}

fn tool_def(path: &str, method: &str, operation: &Value, schemas: &Value) -> ToolDef {
    let mut properties = Map::new();
    let mut required = Vec::new();
    let mut path_params = Vec::new();
    let mut query_params = Vec::new();
    for param in operation["parameters"].as_array().into_iter().flatten() {
        let name = param["name"].as_str().unwrap_or_default().to_owned();
        let mut schema = param["schema"].clone();
        if let Some(description) = param.get("description") {
            schema["description"] = description.clone();
        }
        properties.insert(name.clone(), schema);
        if param["required"] == true {
            required.push(Value::from(name.clone()));
        }
        match param["in"].as_str() {
            Some("path") => path_params.push(name),
            _ => query_params.push(name),
        }
    }
    let body = &operation["requestBody"];
    if let Some(schema) = body["content"]["application/json"].get("schema") {
        properties.insert("body".to_owned(), schema.clone());
        if body["required"] == true {
            required.push("body".into());
        }
    }
    let mut input = json!({"type": "object", "properties": properties, "required": required});
    let defs = used_schemas(&input, schemas);
    if !defs.is_empty() {
        input["$defs"] = Value::Object(defs);
    }
    let input = serde_json::from_str::<JsonObject>(
        &input
            .to_string()
            .replace("#/components/schemas/", "#/$defs/"),
    )
    .expect("schema is an object");
    let name = operation["operationId"]
        .as_str()
        .unwrap_or_default()
        .to_owned();
    let method = method.to_uppercase();
    let description = [&operation["summary"], &operation["description"]]
        .into_iter()
        .filter_map(Value::as_str)
        .chain([format!("`{method} {path}`").as_str()])
        .collect::<Vec<_>>()
        .join("\n\n");
    ToolDef {
        tool: Tool::new(name, description, input),
        method: method.parse().expect("http method"),
        path: path.to_owned(),
        path_params,
        query_params,
    }
}

/// Os componentes referenciados (direta ou indiretamente) por `value`.
fn used_schemas(value: &Value, schemas: &Value) -> Map<String, Value> {
    let mut used = Map::new();
    let mut pending = vec![value.clone()];
    while let Some(value) = pending.pop() {
        for name in refs(&value) {
            if !used.contains_key(&name) {
                let schema = schemas[&name].clone();
                pending.push(schema.clone());
                used.insert(name, schema);
            }
        }
    }
    used
}

fn refs(value: &Value) -> Vec<String> {
    match value {
        Value::Object(map) => map
            .iter()
            .flat_map(|(key, value)| match (key.as_str(), value) {
                ("$ref", Value::String(target)) => target
                    .strip_prefix("#/components/schemas/")
                    .map(str::to_owned)
                    .into_iter()
                    .collect(),
                _ => refs(value),
            })
            .collect(),
        Value::Array(items) => items.iter().flat_map(refs).collect(),
        _ => Vec::new(),
    }
}

/// Codifica para URL tudo que não é caractere não reservado (RFC 3986).
fn encode(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn as_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        other => other.to_string(),
    }
}

impl ToolDef {
    fn request(&self, arguments: &JsonObject) -> Request<Body> {
        let mut uri = self.path.clone();
        for name in &self.path_params {
            let value = arguments.get(name).map(as_text).unwrap_or_default();
            uri = uri.replace(&format!("{{{name}}}"), &encode(&value));
        }
        let query: Vec<String> = self
            .query_params
            .iter()
            .filter_map(|name| {
                let value = arguments.get(name).filter(|v| !v.is_null())?;
                Some(format!("{}={}", encode(name), encode(&as_text(value))))
            })
            .collect();
        if !query.is_empty() {
            uri = format!("{uri}?{}", query.join("&"));
        }
        let body = arguments
            .get("body")
            .map_or_else(Body::empty, |body| Body::from(body.to_string()));
        Request::builder()
            .method(self.method.clone())
            .uri(uri)
            .header("content-type", "application/json")
            .body(body)
            .expect("valid request")
    }
}

impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("buck-kit", env!("CARGO_PKG_VERSION")))
            .with_instructions(
                "Finanças pessoais do buck-kit. Valores sempre em centavos inteiros. \
                 Para análises, chame get_schema antes de run_query.",
            )
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let tools = self.tools.iter().map(|def| def.tool.clone()).collect();
        Ok(ListToolsResult::with_all_items(tools))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let def = self
            .tools
            .iter()
            .find(|def| def.tool.name == request.name)
            .ok_or_else(|| {
                ErrorData::invalid_params(format!("unknown tool: {}", request.name), None)
            })?;
        let arguments = request.arguments.unwrap_or_default();
        let response = self
            .router
            .clone()
            .oneshot(def.request(&arguments))
            .await
            .expect("router is infallible");
        let status = response.status();
        let bytes = to_bytes(response.into_body(), usize::MAX)
            .await
            .map_err(|error| ErrorData::internal_error(error.to_string(), None))?;
        let text = match String::from_utf8_lossy(&bytes) {
            body if body.is_empty() => status.to_string(),
            body => body.into_owned(),
        };
        let content = vec![ContentBlock::text(text)];
        let result = if status.is_client_error() || status.is_server_error() {
            CallToolResult::error(content)
        } else {
            CallToolResult::success(content)
        };
        Ok(result.into())
    }
}
