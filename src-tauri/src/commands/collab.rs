use serde::Serialize;
use std::net::UdpSocket;
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollabHostInfo {
    pub active: bool,
    pub port: u16,
    pub room_code: String,
    pub host_name: String,
    pub workspace_path: String,
    pub local_url: String,
    pub lan_url: Option<String>,
    pub public_url: Option<String>,
    pub port_forward_status: String,
}

struct CollabServerState {
    info: CollabHostInfo,
    shutdown_tx: Option<tokio::sync::oneshot::Sender<()>>,
    tunnel_child: Option<std::process::Child>,
}

static COLLAB_STATE: OnceLock<Arc<Mutex<Option<CollabServerState>>>> = OnceLock::new();

fn collab_state() -> &'static Arc<Mutex<Option<CollabServerState>>> {
    COLLAB_STATE.get_or_init(|| Arc::new(Mutex::new(None)))
}

fn sha1_digest(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;

    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for i in 0..80 {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(w[i]);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    for (i, h) in [h0, h1, h2, h3, h4].iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&h.to_be_bytes());
    }
    out
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn detect_lan_ip() -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("8.8.8.8:80").ok()?;
    let addr = sock.local_addr().ok()?;
    let ip = addr.ip().to_string();
    if ip == "127.0.0.1" || ip == "0.0.0.0" {
        None
    } else {
        Some(ip)
    }
}

async fn try_upnp_port_forward(lan_ip: &str, port: u16) -> Option<String> {
    let ssdp_msg = concat!(
        "M-SEARCH * HTTP/1.1\r\n",
        "HOST: 239.255.255.250:1900\r\n",
        "MAN: \"ssdp:discover\"\r\n",
        "MX: 2\r\n",
        "ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n"
    );
    let sock = tokio::net::UdpSocket::bind("0.0.0.0:0").await.ok()?;
    sock.send_to(ssdp_msg.as_bytes(), "239.255.255.250:1900")
        .await
        .ok()?;

    let mut buf = [0u8; 2048];
    let n = tokio::time::timeout(std::time::Duration::from_millis(1200), sock.recv(&mut buf))
        .await
        .ok()?
        .ok()?;
    let resp = String::from_utf8_lossy(&buf[..n]);
    let location = resp.lines().find_map(|line| {
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("location:") {
            Some(line[9..].trim().to_string())
        } else {
            None
        }
    })?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
        .ok()?;
    let xml = client.get(&location).send().await.ok()?.text().await.ok()?;

    // Extract WANIPConnection or WANPPPConnection controlURL
    let service_marker = if xml.contains("WANIPConnection") {
        "WANIPConnection"
    } else if xml.contains("WANPPPConnection") {
        "WANPPPConnection"
    } else {
        return None;
    };
    let idx = xml.find(service_marker)?;
    let slice = &xml[idx..];
    let ctrl_start = slice.find("<controlURL>")? + "<controlURL>".len();
    let ctrl_end = slice[ctrl_start..].find("</controlURL>")?;
    let ctrl_path = slice[ctrl_start..ctrl_start + ctrl_end].trim();

    let base_end = location.find("://").and_then(|p| {
        location[p + 3..]
            .find('/')
            .map(|slash| p + 3 + slash)
    })?;
    let control_url = if ctrl_path.starts_with("http") {
        ctrl_path.to_string()
    } else if ctrl_path.starts_with('/') {
        format!("{}{}", &location[..base_end], ctrl_path)
    } else {
        format!("{}/{}", &location[..base_end], ctrl_path)
    };

    let soap_add = format!(
        r#"<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:AddPortMapping xmlns:u="urn:schemas-upnp-org:service:{service_marker}:1">
      <NewRemoteHost></NewRemoteHost>
      <NewExternalPort>{port}</NewExternalPort>
      <NewProtocol>TCP</NewProtocol>
      <NewInternalPort>{port}</NewInternalPort>
      <NewInternalClient>{lan_ip}</NewInternalClient>
      <NewEnabled>1</NewEnabled>
      <NewPortMappingDescription>MCode Collab</NewPortMappingDescription>
      <NewLeaseDuration>3600</NewLeaseDuration>
    </u:AddPortMapping>
  </s:Body>
</s:Envelope>"#
    );

    let add_res = client
        .post(&control_url)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header(
            "SOAPAction",
            format!("\"urn:schemas-upnp-org:service:{service_marker}:1#AddPortMapping\""),
        )
        .body(soap_add)
        .send()
        .await
        .ok()?;
    if !add_res.status().is_success() {
        return None;
    }

    let soap_ip = format!(
        r#"<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:GetExternalIPAddress xmlns:u="urn:schemas-upnp-org:service:{service_marker}:1"></u:GetExternalIPAddress>
  </s:Body>
</s:Envelope>"#
    );
    let ip_xml = client
        .post(&control_url)
        .header("Content-Type", "text/xml; charset=\"utf-8\"")
        .header(
            "SOAPAction",
            format!("\"urn:schemas-upnp-org:service:{service_marker}:1#GetExternalIPAddress\""),
        )
        .body(soap_ip)
        .send()
        .await
        .ok()?
        .text()
        .await
        .ok()?;
    let ip_s = ip_xml.find("<NewExternalIPAddress>")? + "<NewExternalIPAddress>".len();
    let ip_e = ip_xml[ip_s..].find("</NewExternalIPAddress>")?;
    let ext_ip = ip_xml[ip_s..ip_s + ip_e].trim().to_string();
    if ext_ip.is_empty() {
        None
    } else {
        Some(format!("ws://{ext_ip}:{port}"))
    }
}

fn spawn_public_tunnel(port: u16) -> Option<(std::process::Child, String)> {
    // 1. Try cloudflared quick tunnel if installed
    if let Ok(mut child) = std::process::Command::new("cloudflared")
        .args(["tunnel", "--url", &format!("http://127.0.0.1:{port}")])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        if let Some(stderr) = child.stderr.take() {
            let reader = std::io::BufReader::new(stderr);
            let start = std::time::Instant::now();
            for line in std::io::BufRead::lines(reader).flatten() {
                if let Some(idx) = line.find("https://") {
                    let rest = &line[idx..];
                    if let Some(end) = rest.find(|c: char| c.is_whitespace()) {
                        let url = rest[..end].replace("https://", "wss://");
                        if url.contains("trycloudflare.com") {
                            return Some((child, url));
                        }
                    } else if rest.contains("trycloudflare.com") {
                        return Some((child, rest.replace("https://", "wss://")));
                    }
                }
                if start.elapsed() > std::time::Duration::from_secs(6) {
                    break;
                }
            }
        }
        let _ = child.kill();
    }
    None
}

async fn write_ws_frame(stream: &mut tokio::net::tcp::OwnedWriteHalf, opcode: u8, payload: &[u8]) -> std::io::Result<()> {
    let mut header = Vec::with_capacity(10);
    header.push(0x80 | (opcode & 0x0f));
    let len = payload.len();
    if len < 126 {
        header.push(len as u8);
    } else if len <= 65535 {
        header.push(126);
        header.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        header.push(127);
        header.extend_from_slice(&(len as u64).to_be_bytes());
    }
    stream.write_all(&header).await?;
    stream.write_all(payload).await?;
    stream.flush().await
}

async fn read_ws_frame(reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>) -> std::io::Result<Option<(u8, Vec<u8>)>> {
    let mut head = [0u8; 2];
    if reader.read_exact(&mut head).await.is_err() {
        return Ok(None);
    }
    let opcode = head[0] & 0x0f;
    let masked = (head[1] & 0x80) != 0;
    let mut len = (head[1] & 0x7f) as u64;
    if len == 126 {
        let mut ext = [0u8; 2];
        reader.read_exact(&mut ext).await?;
        len = u16::from_be_bytes(ext) as u64;
    } else if len == 127 {
        let mut ext = [0u8; 8];
        reader.read_exact(&mut ext).await?;
        len = u64::from_be_bytes(ext);
    }
    if len > 8 * 1024 * 1024 {
        return Ok(None);
    }
    let mut mask = [0u8; 4];
    if masked {
        reader.read_exact(&mut mask).await?;
    }
    let mut payload = vec![0u8; len as usize];
    reader.read_exact(&mut payload).await?;
    if masked {
        for (i, b) in payload.iter_mut().enumerate() {
            *b ^= mask[i % 4];
        }
    }
    Ok(Some((opcode, payload)))
}

async fn handle_ws_client(stream: TcpStream, tx: broadcast::Sender<String>, mut rx: broadcast::Receiver<String>) {
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut ws_key = None;

    loop {
        let mut line = String::new();
        match reader.read_line(&mut line).await {
            Ok(0) | Err(_) => return,
            Ok(_) => {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    if k.eq_ignore_ascii_case("Sec-WebSocket-Key") {
                        ws_key = Some(v.trim().to_string());
                    }
                }
            }
        }
    }

    let Some(key) = ws_key else {
        let _ = write_half.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").await;
        return;
    };
    let concat = format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    let accept = base64_encode(&sha1_digest(concat.as_bytes()));
    let handshake = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    );
    if write_half.write_all(handshake.as_bytes()).await.is_err() {
        return;
    }

    loop {
        tokio::select! {
            frame = read_ws_frame(&mut reader) => {
                match frame {
                    Ok(Some((0x1, payload))) => {
                        if let Ok(text) = String::from_utf8(payload) {
                            let _ = tx.send(text);
                        }
                    }
                    Ok(Some((0x9, payload))) => {
                        let _ = write_ws_frame(&mut write_half, 0xA, &payload).await;
                    }
                    Ok(Some((0x8, _))) | Ok(None) | Err(_) => break,
                    _ => {}
                }
            }
            msg = rx.recv() => {
                if let Ok(text) = msg {
                    if write_ws_frame(&mut write_half, 0x1, text.as_bytes()).await.is_err() {
                        break;
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub async fn start_collab_host(
    workspace_path: String,
    host_name: String,
) -> Result<CollabHostInfo, String> {
    let _ = stop_collab_host().await;

    let listener = match TcpListener::bind("0.0.0.0:43120").await {
        Ok(l) => l,
        Err(_) => TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| format!("Failed to bind collab server: {e}"))?,
    };
    let port = listener
        .local_addr()
        .map_err(|e| e.to_string())?
        .port();
    let room_code = uuid::Uuid::new_v4()
        .to_string()
        .replace('-', "")
        .chars()
        .take(6)
        .collect::<String>()
        .to_uppercase();

    let lan_ip = detect_lan_ip();
    let lan_url = lan_ip.as_ref().map(|ip| format!("ws://{ip}:{port}"));

    let mut public_url = None;
    let mut port_forward_status = "LAN Ready (same Wi-Fi / local network)".to_string();
    let mut tunnel_child = None;

    if let Some(ref ip) = lan_ip {
        if let Some(ext_url) = try_upnp_port_forward(ip, port).await {
            public_url = Some(ext_url);
            port_forward_status = format!("UPnP Port Forwarded (:{port})");
        }
    }

    if public_url.is_none() {
        if let Some((child, tun_url)) = tokio::task::spawn_blocking(move || spawn_public_tunnel(port))
            .await
            .ok()
            .flatten()
        {
            public_url = Some(tun_url);
            tunnel_child = Some(child);
            port_forward_status = "Public Cloudflared Tunnel Active".to_string();
        }
    }

    let (tx, _) = broadcast::channel::<String>(128);
    let (shutdown_tx, mut shutdown_rx) = tokio::sync::oneshot::channel::<()>();

    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = &mut shutdown_rx => break,
                accepted = listener.accept() => {
                    if let Ok((stream, _)) = accepted {
                        let tx_c = tx.clone();
                        let rx_c = tx.subscribe();
                        tokio::spawn(handle_ws_client(stream, tx_c, rx_c));
                    }
                }
            }
        }
    });

    let info = CollabHostInfo {
        active: true,
        port,
        room_code,
        host_name,
        workspace_path,
        local_url: format!("ws://127.0.0.1:{port}"),
        lan_url,
        public_url,
        port_forward_status,
    };

    let mut guard = collab_state().lock().map_err(|e| e.to_string())?;
    *guard = Some(CollabServerState {
        info: info.clone(),
        shutdown_tx: Some(shutdown_tx),
        tunnel_child,
    });

    Ok(info)
}

#[tauri::command]
pub async fn stop_collab_host() -> Result<(), String> {
    let mut guard = collab_state().lock().map_err(|e| e.to_string())?;
    if let Some(mut st) = guard.take() {
        if let Some(tx) = st.shutdown_tx.take() {
            let _ = tx.send(());
        }
        if let Some(mut child) = st.tunnel_child.take() {
            let _ = child.kill();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn get_collab_status() -> Result<CollabHostInfo, String> {
    let guard = collab_state().lock().map_err(|e| e.to_string())?;
    if let Some(st) = guard.as_ref() {
        Ok(st.info.clone())
    } else {
        Ok(CollabHostInfo {
            active: false,
            port: 0,
            room_code: String::new(),
            host_name: String::new(),
            workspace_path: String::new(),
            local_url: String::new(),
            lan_url: None,
            public_url: None,
            port_forward_status: "Inactive".to_string(),
        })
    }
}
