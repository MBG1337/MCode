use serde_json::Value;

#[derive(Default)]
pub(super) struct Stream {
    answered: bool,
    pub error: Option<String>,
}

#[derive(Debug, PartialEq)]
pub(super) enum Event {
    Text(String),
    Activity(String),
}

fn tool(name: &str, args: &Value) -> Event {
    let name = name.to_ascii_lowercase();
    let action = match name.as_str() {
        "read_file" | "view_file" | "read" | "view" => "Reading file",
        "list_dir" | "list_directory" | "list" => "Listing files",
        "replace_file_content"
        | "multi_replace_file_content"
        | "edit_file"
        | "edit"
        | "multiedit"
        | "apply_patch"
        | "replace" => "Editing files",
        "write_file" | "write_to_file" | "write" => "Writing file",
        "run_command" | "run_shell_command" | "bash" | "shell" | "exec" => "Running a command",
        "grep_search" | "find_by_name" | "grep" | "glob" | "search" | "search_file_content" => {
            "Searching workspace"
        }
        "search_web" | "websearch" | "web_search" => "Searching the web",
        "" => "Using a tool",
        _ => &name.replace('_', " "),
    };
    // Only display basenames, never raw commands, arguments or tool output.
    let path = [
        "AbsolutePath",
        "TargetFile",
        "DirectoryPath",
        "file_path",
        "filePath",
        "path",
    ]
    .iter()
    .find_map(|k| args.get(k)?.as_str())
    .and_then(|s| s.rsplit(['/', '\\']).next())
    .filter(|s| !s.is_empty());
    let label = match path {
        Some(file) => format!("{action} · {file}"),
        None => action.to_owned(),
    };
    Event::Activity(label.chars().take(140).collect())
}

impl Stream {
    fn text(&mut self, text: &str, out: &mut Vec<Event>) {
        if !text.is_empty() {
            self.answered = true;
            out.push(Event::Text(text.to_owned()));
        }
    }

    pub fn parse(&mut self, raw: &str) -> Vec<Event> {
        let mut out = Vec::new();
        let Ok(v) = serde_json::from_str::<Value>(raw) else {
            if !raw.trim().is_empty() && !raw.trim_start().starts_with('{') {
                self.text(raw, &mut out);
            }
            return out;
        };
        let kind = v["event"].as_str().or(v["type"].as_str()).unwrap_or("");
        let string = |p: &str| v.pointer(p).and_then(Value::as_str).unwrap_or("");
        match kind {
            "init" | "thread.started" | "turn.started" | "step_start" | "system" => {
                out.push(Event::Activity("Working".into()));
            }
            "step_update" => {
                let step = &v["step_update"];
                match string("/step_update/step_type") {
                    "agent_response" => self.text(string("/step_update/text_delta"), &mut out),
                    "tool" => out.push(tool(
                        step["tool_name"]
                            .as_str()
                            .unwrap_or(string("/step_update/tool_info/name")),
                        &step["tool_info"]["parameters"],
                    )),
                    "subagent" => out.push(Event::Activity("Working with a subagent".into())),
                    _ => {}
                }
            }
            "item.started" | "item.completed" => {
                let finished = kind == "item.completed";
                let item = &v["item"];
                match string("/item/type") {
                    "agent_message" if finished => {
                        if self.answered {
                            out.push(Event::Text("\n\n".into()));
                        }
                        self.text(string("/item/text"), &mut out);
                    }
                    "command_execution" => out.push(tool("shell", &Value::Null)),
                    "file_change" => out.push(tool("edit", &item["changes"][0])),
                    "mcp_tool_call" => out.push(tool(string("/item/tool"), &item["arguments"])),
                    "web_search" => out.push(tool("web_search", &Value::Null)),
                    "reasoning" => out.push(Event::Activity("Thinking".into())),
                    _ => {}
                }
            }
            "tool_use" | "tool_call" => {
                let name = v["tool_name"]
                    .as_str()
                    .or(v["name"].as_str())
                    .or(v["part"]["tool"].as_str())
                    .unwrap_or("");
                let args = v
                    .get("parameters")
                    .or(v.get("input"))
                    .or(v.get("args"))
                    .unwrap_or(&v["part"]["state"]["input"]);
                out.push(tool(name, args));
            }
            "tool_result" => out.push(Event::Activity(
                if v["status"] == "error" || v["is_error"] == true {
                    "Tool reported an error"
                } else {
                    "Tool finished"
                }
                .into(),
            )),
            "assistant" | "message" if v["role"] != "user" && v["message"]["role"] != "user" => {
                let body = v.get("message").unwrap_or(&v);
                if let Some(parts) = body["content"].as_array() {
                    for part in parts {
                        match part["type"].as_str() {
                            Some("tool_use") => {
                                out.push(tool(part["name"].as_str().unwrap_or(""), &part["input"]))
                            }
                            Some("thinking") => out.push(Event::Activity("Thinking".into())),
                            Some("text") => {
                                self.text(part["text"].as_str().unwrap_or(""), &mut out)
                            }
                            _ => {}
                        }
                    }
                } else if let Some(text) = body["content"].as_str().or(body["text"].as_str()) {
                    self.text(text, &mut out);
                }
            }
            "text" | "text_delta" | "response.output_text.delta" => {
                let text = v["part"]["text"]
                    .as_str()
                    .or(v["text"].as_str())
                    .or(v["delta"].as_str())
                    .unwrap_or("");
                self.text(text, &mut out);
            }
            "thinking" | "reasoning" | "thought" => out.push(Event::Activity("Thinking".into())),
            "reasoning_summary" | "response.reasoning_summary_text.done" => {
                let summary = string("/text").trim();
                if !summary.is_empty() {
                    out.push(Event::Activity(summary.chars().take(350).collect()));
                }
            }
            "error" | "turn.failed" => {
                self.error = Some(
                    v["error"]["message"]
                        .as_str()
                        .or(v["error"]["data"]["message"].as_str())
                        .or(v["error"].as_str())
                        .or(v["message"].as_str())
                        .unwrap_or("Agent run failed")
                        .to_string(),
                );
            }
            "result" => {
                let result = &v["result"];
                if result["status"] == "ERROR" || v["is_error"] == true || v["status"] == "error" {
                    self.error = Some(
                        result["error"]
                            .as_str()
                            .or(result.as_str())
                            .or(v["error"]["message"].as_str())
                            .unwrap_or("Agent run failed")
                            .to_string(),
                    );
                } else if !self.answered {
                    self.text(
                        result["response"]
                            .as_str()
                            .or(result.as_str())
                            .or(v["response"].as_str())
                            .unwrap_or(""),
                        &mut out,
                    );
                }
            }
            _ => {}
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::{Event::*, Stream};

    #[test]
    fn antigravity_reports_tools_without_echoing_inputs_or_repeating_result() {
        let mut s = Stream::default();
        assert!(s.parse(r#"{"event":"step_update","step_update":{"step_type":"user_input","text_delta":"private input"}}"#).is_empty());
        assert_eq!(s.parse(r#"{"event":"step_update","step_update":{"step_type":"tool","state":"ACTIVE","tool_name":"view_file","tool_info":{"parameters":{"AbsolutePath":"src/App.tsx"},"output":"private"}}}"#), [Activity("Reading file · App.tsx".into())]);
        assert_eq!(s.parse(r#"{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Hello "}}"#), [Text("Hello ".into())]);
        assert!(s
            .parse(r#"{"event":"result","result":{"response":"Hello "}}"#)
            .is_empty());
    }

    #[test]
    fn answer_and_error_fallback() {
        let mut s = Stream::default();
        assert_eq!(
            s.parse(r#"{"event":"result","result":{"response":"Done"}}"#),
            [Text("Done".into())]
        );
        s.parse(r#"{"event":"result","result":{"status":"ERROR","error":"failed"}}"#);
        assert_eq!(s.error.as_deref(), Some("failed"));
    }

    #[test]
    fn cli_events_are_separate_from_answers() {
        let mut s = Stream::default();
        assert_eq!(
            s.parse(
                r#"{"type":"item.started","item":{"type":"command_execution","command":"private"}}"#
            ),
            [Activity("Running a command".into())]
        );
        assert_eq!(s.parse(r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"private"},{"type":"tool_use","name":"Read","input":{"file_path":"a.rs"}}]}}"#), [Activity("Thinking".into()),Activity("Reading file · a.rs".into())]);
        assert_eq!(
            s.parse(r#"{"type":"message","role":"assistant","delta":true,"content":"ok"}"#),
            [Text("ok".into())]
        );
        assert_eq!(
            s.parse(r#"{"type":"text","part":{"text":"test"}}"#),
            [Text("test".into())]
        );
    }
}
