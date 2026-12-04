use std::collections::HashMap;
use std::sync::Arc;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct PreviewProxyState {
    proxies: Arc<Mutex<HashMap<u16, u16>>>,
}

#[tauri::command]
pub async fn ensure_preview_proxy(
    state: tauri::State<'_, PreviewProxyState>,
    target_port: u16,
) -> Result<u16, String> {
    if target_port == 0 {
        return Err("Invalid target port".to_string());
    }

    let mut map = state.proxies.lock().await;
    if let Some(&existing_port) = map.get(&target_port) {
        return Ok(existing_port);
    }

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("Failed to bind preview proxy: {e}"))?;
    let proxy_port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read proxy port: {e}"))?
        .port();

    map.insert(target_port, proxy_port);
    drop(map);

    tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((client, _)) => {
                    tokio::spawn(handle_connection(client, target_port, proxy_port));
                }
                Err(_) => break,
            }
        }
    });

    Ok(proxy_port)
}

async fn connect_upstream(target_port: u16) -> Result<TcpStream, std::io::Error> {
    match TcpStream::connect(("127.0.0.1", target_port)).await {
        Ok(stream) => Ok(stream),
        Err(_) => TcpStream::connect(("::1", target_port)).await,
    }
}

async fn read_http_head(stream: &mut TcpStream) -> Result<(Vec<u8>, Vec<u8>), ()> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];

    loop {
        let n = stream.read(&mut chunk).await.map_err(|_| ())?;
        if n == 0 {
            return Err(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = find_header_end(&buf) {
            let head = buf[..pos].to_vec();
            let leftover = buf[pos + 4..].to_vec();
            return Ok((head, leftover));
        }
        if buf.len() > 64 * 1024 {
            return Err(());
        }
    }
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn strip_frame_ancestors(csp: &str) -> String {
    csp.split(';')
        .map(str::trim)
        .filter(|dir| {
            !dir.is_empty() && !dir.to_ascii_lowercase().starts_with("frame-ancestors")
        })
        .collect::<Vec<_>>()
        .join("; ")
}

async fn handle_connection(mut client: TcpStream, target_port: u16, proxy_port: u16) {
    let Ok((req_head_bytes, req_leftover)) = read_http_head(&mut client).await else {
        return;
    };

    let req_head_str = String::from_utf8_lossy(&req_head_bytes);
    let mut lines = req_head_str.split("\r\n");
    let Some(request_line) = lines.next() else {
        return;
    };

    let header_lines: Vec<&str> = lines.collect();
    let is_websocket = header_lines.iter().any(|line| {
        line.split_once(':').is_some_and(|(name, val)| {
            name.trim().eq_ignore_ascii_case("upgrade")
                && val.trim().eq_ignore_ascii_case("websocket")
        })
    });

    let mut rewritten_headers = Vec::new();
    let proxy_origin = format!("http://127.0.0.1:{proxy_port}");
    let proxy_localhost_origin = format!("http://localhost:{proxy_port}");
    let target_origin = format!("http://localhost:{target_port}");

    for line in header_lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, val)) = line.split_once(':') {
            let lower = name.trim().to_ascii_lowercase();
            let val_trimmed = val.trim();
            match lower.as_str() {
                "host" => {
                    rewritten_headers.push(format!("Host: localhost:{target_port}"));
                }
                "origin" => {
                    let next_origin = val_trimmed
                        .replace(&proxy_origin, &target_origin)
                        .replace(&proxy_localhost_origin, &target_origin);
                    rewritten_headers.push(format!("Origin: {next_origin}"));
                }
                "referer" => {
                    let next_ref = val_trimmed
                        .replace(&proxy_origin, &target_origin)
                        .replace(&proxy_localhost_origin, &target_origin);
                    rewritten_headers.push(format!("Referer: {next_ref}"));
                }
                "connection" => {
                    if is_websocket {
                        rewritten_headers.push(line.to_string());
                    }
                }
                _ => {
                    rewritten_headers.push(line.to_string());
                }
            }
        }
    }

    if !is_websocket {
        rewritten_headers.push("Connection: close".to_string());
    }

    let Ok(mut upstream) = connect_upstream(target_port).await else {
        let html = format!(
            "<!doctype html><html><body style=\"margin:0;background:#0d1017;color:#c8d1e0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;\"><div style=\"text-align:center;max-width:420px;padding:24px;\"><div style=\"font-size:15px;font-weight:600;margin-bottom:8px;\">Unable to reach localhost:{target_port}</div><div style=\"font-size:13px;color:#8b95a7;line-height:1.5;\">Make sure your dev server is running on port {target_port}, then click Reload.</div></div></body></html>"
        );
        let resp = format!(
            "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
        );
        let _ = client.write_all(resp.as_bytes()).await;
        return;
    };

    let mut out_req = format!("{request_line}\r\n");
    for h in &rewritten_headers {
        out_req.push_str(h);
        out_req.push_str("\r\n");
    }
    out_req.push_str("\r\n");

    if upstream.write_all(out_req.as_bytes()).await.is_err() {
        return;
    }
    if !req_leftover.is_empty() && upstream.write_all(&req_leftover).await.is_err() {
        return;
    }

    if is_websocket {
        let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
        return;
    }

    let Ok((resp_head_bytes, resp_leftover)) = read_http_head(&mut upstream).await else {
        return;
    };

    let resp_head_str = String::from_utf8_lossy(&resp_head_bytes);
    let mut resp_lines = resp_head_str.split("\r\n");
    let Some(status_line) = resp_lines.next() else {
        return;
    };

    if status_line.contains(" 101 ") {
        let _ = client.write_all(&resp_head_bytes).await;
        let _ = client.write_all(b"\r\n\r\n").await;
        if !resp_leftover.is_empty() {
            let _ = client.write_all(&resp_leftover).await;
        }
        let _ = tokio::io::copy_bidirectional(&mut client, &mut upstream).await;
        return;
    }

    let mut out_resp = format!("{status_line}\r\n");
    let target_ip_origin = format!("http://127.0.0.1:{target_port}");

    for line in resp_lines {
        if line.is_empty() {
            continue;
        }
        if let Some((name, val)) = line.split_once(':') {
            let lower = name.trim().to_ascii_lowercase();
            let val_trimmed = val.trim();
            match lower.as_str() {
                "x-frame-options" | "connection" | "keep-alive" => {}
                "content-security-policy" => {
                    let cleaned = strip_frame_ancestors(val_trimmed);
                    if !cleaned.is_empty() {
                        out_resp.push_str(&format!("Content-Security-Policy: {cleaned}\r\n"));
                    }
                }
                "location" => {
                    let rewritten_loc = val_trimmed
                        .replace(&target_origin, &proxy_origin)
                        .replace(&target_ip_origin, &proxy_origin);
                    out_resp.push_str(&format!("Location: {rewritten_loc}\r\n"));
                }
                _ => {
                    out_resp.push_str(line);
                    out_resp.push_str("\r\n");
                }
            }
        }
    }
    out_resp.push_str("Connection: close\r\n\r\n");

    if client.write_all(out_resp.as_bytes()).await.is_err() {
        return;
    }
    if !resp_leftover.is_empty() && client.write_all(&resp_leftover).await.is_err() {
        return;
    }
    let _ = tokio::io::copy(&mut upstream, &mut client).await;
}
