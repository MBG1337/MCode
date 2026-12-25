//! RPC wire protocol and canonical `MainContext` / `ExtHostContext` proxy IDs,
//! mirroring `rokartur/rscode`'s `exthost/src/rpc.rs` and `proxy_ids.rs` (VS Code `rpcProtocol.ts`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io;

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RpcMessageType {
    RequestJSONArgs = 1,
    RequestJSONArgsWithCancellation = 2,
    RequestMixedArgs = 3,
    RequestMixedArgsWithCancellation = 4,
    Acknowledged = 5,
    Cancel = 6,
    ReplyOKEmpty = 7,
    ReplyOKVSBuffer = 8,
    ReplyOKJSON = 9,
    ReplyOKJSONWithBuffers = 10,
    ReplyErrError = 11,
    ReplyErrEmpty = 12,
}

impl RpcMessageType {
    pub fn from_u8(v: u8) -> io::Result<Self> {
        match v {
            1 => Ok(Self::RequestJSONArgs),
            2 => Ok(Self::RequestJSONArgsWithCancellation),
            3 => Ok(Self::RequestMixedArgs),
            4 => Ok(Self::RequestMixedArgsWithCancellation),
            5 => Ok(Self::Acknowledged),
            6 => Ok(Self::Cancel),
            7 => Ok(Self::ReplyOKEmpty),
            8 => Ok(Self::ReplyOKVSBuffer),
            9 => Ok(Self::ReplyOKJSON),
            10 => Ok(Self::ReplyOKJSONWithBuffers),
            11 => Ok(Self::ReplyErrError),
            12 => Ok(Self::ReplyErrEmpty),
            other => Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Unknown RPC message type: {other}"),
            )),
        }
    }
}

/// Canonical `MainThread*` proxy IDs matching upstream VS Code's `extHost.protocol.ts`.
pub mod main_context {
    pub const COMMANDS: &str = "MainThreadCommands";
    pub const DOCUMENTS: &str = "MainThreadDocuments";
    pub const DOCUMENT_CONTENT_PROVIDERS: &str = "MainThreadDocumentContentProviders";
    pub const TEXT_EDITORS: &str = "MainThreadTextEditors";
    pub const EDITOR_TABS: &str = "MainThreadEditorTabs";
    pub const BULK_EDITS: &str = "MainThreadBulkEdits";
    pub const LANGUAGE_FEATURES: &str = "MainThreadLanguageFeatures";
    pub const DIAGNOSTICS: &str = "MainThreadDiagnostics";
    pub const MESSAGE_SERVICE: &str = "MainThreadMessageService";
    pub const QUICK_OPEN: &str = "MainThreadQuickOpen";
    pub const STATUS_BAR: &str = "MainThreadStatusBar";
    pub const OUTPUT_SERVICE: &str = "MainThreadOutputService";
    pub const STORAGE: &str = "MainThreadStorage";
    pub const SECRET_STATE: &str = "MainThreadSecretState";
    pub const CONFIGURATION: &str = "MainThreadConfiguration";
    pub const WORKSPACE: &str = "MainThreadWorkspace";
    pub const FILE_SYSTEM: &str = "MainThreadFileSystem";
    pub const FILE_SYSTEM_EVENT_SERVICE: &str = "MainThreadFileSystemEventService";
    pub const CLIPBOARD: &str = "MainThreadClipboard";
    pub const WINDOW: &str = "MainThreadWindow";
    pub const TREE_VIEWS: &str = "MainThreadTreeViews";
    pub const WEBVIEWS: &str = "MainThreadWebviews";
    pub const WEBVIEW_VIEWS: &str = "MainThreadWebviewViews";
    pub const DEBUG_SERVICE: &str = "MainThreadDebugService";
    pub const SCM: &str = "MainThreadSCM";
    pub const TERMINAL_SERVICE: &str = "MainThreadTerminalService";
    pub const TASK: &str = "MainThreadTask";
    pub const PROGRESS: &str = "MainThreadProgress";
    pub const DECORATIONS: &str = "MainThreadDecorations";
    pub const TELEMETRY: &str = "MainThreadTelemetry";
    pub const LOGGER: &str = "MainThreadLogger";
    pub const AUTHENTICATION: &str = "MainThreadAuthentication";
    pub const EXTENSION_SERVICE: &str = "MainThreadExtensionService";
    pub const ERRORS: &str = "MainThreadErrors";
    pub const DIALOGS: &str = "MainThreadDialogs";
    pub const COMMENTS: &str = "MainThreadComments";
    pub const SEARCH: &str = "MainThreadSearch";
    pub const TIMELINE: &str = "MainThreadTimeline";
    pub const CUSTOM_EDITORS: &str = "MainThreadCustomEditors";
    pub const COLLAB_OR_ENV: &str = "MainThreadEnv";
}

#[allow(dead_code)]
pub mod ext_host_context {
    pub const EXTENSION_SERVICE: &str = "ExtHostExtensionService";
    pub const COMMANDS: &str = "ExtHostCommands";
    pub const DOCUMENTS_AND_EDITORS: &str = "ExtHostDocumentsAndEditors";
    pub const LANGUAGE_FEATURES: &str = "ExtHostLanguageFeatures";
    pub const DIAGNOSTICS: &str = "ExtHostDiagnostics";
    pub const CONFIGURATION: &str = "ExtHostConfiguration";
    pub const WORKSPACE: &str = "ExtHostWorkspace";
    pub const FILE_SYSTEM: &str = "ExtHostFileSystem";
    pub const FILE_SYSTEM_EVENT_SERVICE: &str = "ExtHostFileSystemEventService";
    pub const TREE_VIEWS: &str = "ExtHostTreeViews";
    pub const WEBVIEWS: &str = "ExtHostWebviews";
    pub const DEBUG_SERVICE: &str = "ExtHostDebugService";
    pub const TERMINAL_SERVICE: &str = "ExtHostTerminalService";
    pub const SCM: &str = "ExtHostSCM";
    pub const QUICK_OPEN: &str = "ExtHostQuickOpen";
    pub const MESSAGE_SERVICE: &str = "ExtHostMessageService";
    pub const TASK: &str = "ExtHostTask";
    pub const REMOTE: &str = "ExtHostRemote";
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcEnvelope {
    pub msg_type: u8,
    pub req: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rpc_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub args: Option<Vec<Value>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub res: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub err: Option<RpcErrorPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcErrorPayload {
    pub name: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
}

impl RpcEnvelope {
    pub fn request(req: u32, rpc_id: impl Into<String>, method: impl Into<String>, args: Vec<Value>) -> Self {
        Self {
            msg_type: RpcMessageType::RequestJSONArgs as u8,
            req,
            rpc_id: Some(rpc_id.into()),
            method: Some(method.into()),
            args: Some(args),
            res: None,
            err: None,
        }
    }

    pub fn reply_ok(req: u32, res: Value) -> Self {
        if res.is_null() {
            Self {
                msg_type: RpcMessageType::ReplyOKEmpty as u8,
                req,
                rpc_id: None,
                method: None,
                args: None,
                res: None,
                err: None,
            }
        } else {
            Self {
                msg_type: RpcMessageType::ReplyOKJSON as u8,
                req,
                rpc_id: None,
                method: None,
                args: None,
                res: Some(res),
                err: None,
            }
        }
    }

    pub fn reply_err(req: u32, message: impl Into<String>) -> Self {
        Self {
            msg_type: RpcMessageType::ReplyErrError as u8,
            req,
            rpc_id: None,
            method: None,
            args: None,
            res: None,
            err: Some(RpcErrorPayload {
                name: "Error".to_string(),
                message: message.into(),
                stack: None,
            }),
        }
    }

    pub fn cancel(req: u32) -> Self {
        Self {
            msg_type: RpcMessageType::Cancel as u8,
            req,
            rpc_id: None,
            method: None,
            args: None,
            res: None,
            err: None,
        }
    }

    pub fn encode(&self) -> io::Result<Vec<u8>> {
        // Binary wire prefix: [rpc_msg_type: u8, req_id: u32be] followed by UTF-8 JSON body
        // (avoids redundant parsing when dispatching replies/cancels in hot paths).
        let json = serde_json::to_vec(self)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        let mut out = Vec::with_capacity(5 + json.len());
        out.push(self.msg_type);
        out.extend_from_slice(&self.req.to_be_bytes());
        out.extend_from_slice(&json);
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> io::Result<Self> {
        if bytes.len() < 5 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "RPC payload shorter than 5-byte prefix",
            ));
        }
        let _ = RpcMessageType::from_u8(bytes[0])?;
        serde_json::from_slice(&bytes[5..])
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
    }

    pub fn is_reply(&self) -> bool {
        matches!(
            RpcMessageType::from_u8(self.msg_type).ok(),
            Some(
                RpcMessageType::ReplyOKEmpty
                    | RpcMessageType::ReplyOKJSON
                    | RpcMessageType::ReplyOKVSBuffer
                    | RpcMessageType::ReplyOKJSONWithBuffers
                    | RpcMessageType::ReplyErrError
                    | RpcMessageType::ReplyErrEmpty
            )
        )
    }

    pub fn is_request(&self) -> bool {
        matches!(
            RpcMessageType::from_u8(self.msg_type).ok(),
            Some(
                RpcMessageType::RequestJSONArgs
                    | RpcMessageType::RequestJSONArgsWithCancellation
                    | RpcMessageType::RequestMixedArgs
                    | RpcMessageType::RequestMixedArgsWithCancellation
            )
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trip_rpc_request_and_reply() {
        let req = RpcEnvelope::request(
            7,
            main_context::COMMANDS,
            "$registerCommand",
            vec![json!("prettier.format")],
        );
        let raw = req.encode().unwrap();
        let decoded = RpcEnvelope::decode(&raw).unwrap();
        assert!(decoded.is_request());
        assert_eq!(decoded.req, 7);
        assert_eq!(decoded.rpc_id.as_deref(), Some("MainThreadCommands"));
        assert_eq!(decoded.method.as_deref(), Some("$registerCommand"));

        let ok = RpcEnvelope::reply_ok(7, json!({ "ok": true }));
        let dec_ok = RpcEnvelope::decode(&ok.encode().unwrap()).unwrap();
        assert!(dec_ok.is_reply());
        assert_eq!(dec_ok.res, Some(json!({ "ok": true })));

        let err = RpcEnvelope::reply_err(7, "boom");
        let dec_err = RpcEnvelope::decode(&err.encode().unwrap()).unwrap();
        assert!(dec_err.is_reply());
        assert_eq!(dec_err.err.unwrap().message, "boom");
    }
}
